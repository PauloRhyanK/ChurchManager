import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, CheckCheck, ScanFace, Trash2, UserPlus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, DateField, EmptyState, IconButton, MoneyInput, PageShell, PhoneField } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { faceApi, FaceIdentifyDialog, type IdentifiedInfo, type IdentifiedMember } from "@/features/members/face";
import { MemberSelect } from "@/features/members/shared";
import { SelectField } from "@/features/members/shared/SelectField";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { cellsApi } from "../shared/cells-api";
import { GOD_PRESENCE, todayIso } from "../shared/helpers";
import { cellKeys, type MeetingBody } from "../shared/types";

interface Person {
  memberId: string;
  name: string;
}

/** Lançar (ou editar) a frequência de uma reunião. `/celulas/:id/frequencia/nova` e `.../:mid`. */
export default function MeetingFormPage() {
  const { id = "", mid } = useParams();
  const editing = Boolean(mid);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const back = { to: `/celulas/${id}`, label: "Voltar à célula" };

  const form = useQuery({ queryKey: cellKeys.form(id), queryFn: () => cellsApi.meetingForm(id) });
  const options = useQuery({ queryKey: cellKeys.options, queryFn: cellsApi.options, staleTime: 60_000 });
  const existing = useQuery({
    queryKey: cellKeys.meeting(id, mid ?? ""),
    queryFn: () => cellsApi.meeting(id, mid as string),
    enabled: editing,
  });

  const [ready, setReady] = useState(false);
  const [date, setDate] = useState(todayIso());
  const [canceled, setCanceled] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [pickedMode, setLessonMode] = useState<"church" | "other" | null>(null);
  // Igreja sem lições cadastradas: abre no tema livre, a única opção que dá para salvar.
  const lessonMode = pickedMode ?? (options.data && !options.data.lessons.length ? "other" : "church");
  const [lessonId, setLessonId] = useState("");
  const [otherTopic, setOtherTopic] = useState("");
  const [god, setGod] = useState<number | null>(null);
  const [happenings, setHappenings] = useState("");
  const [supervisorVisit, setSupervisorVisit] = useState(false);
  const [present, setPresent] = useState<Set<string>>(new Set());
  const [visitors, setVisitors] = useState<Person[]>([]);
  const [newVisitors, setNewVisitors] = useState<{ fullName: string; phone: string; decided: boolean }[]>([]);
  const [decided, setDecided] = useState<Set<string>>(new Set());
  const [hasDecisions, setHasDecisions] = useState(false);
  const [decisions, setDecisions] = useState("1");
  const [offering, setOffering] = useState<number | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [faceOpen, setFaceOpen] = useState(false);
  // A identificação consulta os rostos cadastrados: a API exige editar Pessoas.
  const canUseFace = usePermissions().can("MEMBERS", "EDIT");
  /** Quem já teve o uso do rosto registrado neste lançamento (um registro por pessoa). */
  const faceRecorded = useRef(new Set<string>());

  const roster = useMemo<Person[]>(() => {
    const base = form.data?.roster ?? [];
    const extra = (existing.data?.present ?? []).filter((p) => !base.some((b) => b.memberId === p.memberId));
    return [...base, ...extra];
  }, [form.data, existing.data]);

  useEffect(() => {
    if (ready || !form.data || (editing && !existing.data)) return;
    const m = existing.data;
    if (m) {
      setDate(m.date);
      setCanceled(m.canceled);
      setCancelReason(m.cancelReason ?? "");
      setSpeaker(m.speaker?.memberId ?? null);
      setLessonMode(m.lessonId ? "church" : m.otherTopic ? "other" : null);
      setLessonId(m.lessonId ?? "");
      setOtherTopic(m.otherTopic ?? "");
      setGod(m.godPresence);
      setHappenings(m.happenings ?? "");
      setSupervisorVisit(m.supervisorVisit);
      setPresent(new Set(m.present.map((p) => p.memberId)));
      setVisitors(m.visitors);
      setHasDecisions(m.decisionsCount > 0);
      setDecisions(String(m.decisionsCount || 1));
      setOffering(m.offeringCents || null);
    } else {
      setDate(form.data.suggestedDate);
      setSpeaker(form.data.defaultSpeakerId);
      setPresent(new Set());
    }
    setReady(true);
  }, [ready, form.data, existing.data, editing]);

  const save = useMutation({
    mutationFn: async () => {
      const body: MeetingBody = {
        date,
        canceled,
        cancelReason: canceled ? cancelReason.trim() || null : null,
        speakerMemberId: canceled ? null : speaker,
        lessonId: !canceled && lessonMode === "church" ? lessonId || null : null,
        otherTopic: !canceled && lessonMode === "other" ? otherTopic.trim() || null : null,
        godPresence: canceled ? null : god,
        happenings: canceled ? null : happenings.trim() || null,
        supervisorVisit: canceled ? false : supervisorVisit,
        decisionsCount: canceled || !hasDecisions ? 0 : Math.max(0, Number(decisions) || 0),
        offeringCents: canceled ? 0 : (offering ?? 0),
        presentMemberIds: canceled ? [] : [...present],
        visitorMemberIds: canceled ? [] : visitors.map((v) => v.memberId),
        newVisitors: canceled
          ? []
          : newVisitors
              .filter((v) => v.fullName.trim().length >= 2)
              .map((v) => ({ fullName: v.fullName.trim(), phone: v.phone || null, decided: hasDecisions && v.decided })),
        decisionMemberIds:
          canceled || !hasDecisions ? [] : [...decided].filter((mid2) => present.has(mid2) || visitors.some((v) => v.memberId === mid2)),
      };
      const saved = editing ? await cellsApi.updateMeeting(id, mid as string, body) : await cellsApi.createMeeting(id, body);
      if (photo && !canceled) {
        try {
          await cellsApi.uploadMeetingPhoto(id, saved.id, photo);
        } catch (e) {
          toast.error(`Frequência salva, mas a foto não subiu: ${getApiErrorMessage(e)}`);
        }
      }
      return saved;
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: cellKeys.all });
      void qc.invalidateQueries({ queryKey: ["ledger"] });
      toast.success(editing ? "Frequência atualizada." : "Frequência lançada.");
      // A frequência já está salva; se o Financeiro recusou a oferta (ex.: período fechado), avisa com a mensagem dele.
      if (saved.ledger?.message) toast.warning(saved.ledger.message, { duration: 12_000 });
      navigate(`/celulas/${id}`);
    },
    onError: (e) => setError(getApiErrorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: () => cellsApi.deleteMeeting(id, mid as string),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cellKeys.all });
      toast.success("Reunião excluída.");
      navigate(`/celulas/${id}`);
    },
  });

  const removePhoto = useMutation({
    mutationFn: () => cellsApi.removeMeetingPhoto(id, mid as string),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cellKeys.meeting(id, mid as string) });
      toast.success("Foto removida.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const title = editing ? "Editar frequência" : "Lançar frequência";

  if (form.isError || existing.isError) {
    return (
      <PageShell title={title} back={back}>
        <EmptyState title="Não foi possível abrir a célula" description={getApiErrorMessage(form.error ?? existing.error)} />
      </PageShell>
    );
  }
  if (!ready) {
    return (
      <PageShell title={title} back={back}>
        <Skeleton className="h-64 w-full" />
      </PageShell>
    );
  }

  const toggle = (memberId: string) =>
    setPresent((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });
  /** Marca a presença de quem foi reconhecido; só participantes entram, visitante continua à mão. */
  const onIdentified = async (m: IdentifiedMember, info: IdentifiedInfo) => {
    if (!roster.some((p) => p.memberId === m.id)) {
      throw new Error("Esta pessoa não participa da célula. Adicione-a em Visitantes.");
    }
    if (!info.manual && !faceRecorded.current.has(m.id)) {
      await faceApi.recordUse({
        memberId: m.id,
        context: "CELL_ATTENDANCE",
        contextId: id,
        contextLabel: [form.data?.cellName, date.split("-").reverse().join("/")].filter(Boolean).join(" · ").slice(0, 120),
        score: m.score,
        confirmed: info.confirmed,
      });
      faceRecorded.current.add(m.id);
    }
    setPresent((prev) => new Set(prev).add(m.id));
  };
  const allMarked = roster.length > 0 && roster.every((p) => present.has(p.memberId));

  return (
    <PageShell title={title} description={form.data?.cellName} back={back}>
      <form
        className="mx-auto max-w-2xl space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!date) return setError("Informe a data.");
          if (!canceled && !speaker) return setError("Informe quem ministrou a reunião.");
          if (!canceled && lessonMode === "church" && !lessonId) return setError("Escolha a lição ou informe o tema.");
          if (!canceled && lessonMode === "other" && !otherTopic.trim()) return setError("Informe o tema da reunião.");
          save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="meeting-date">Data</Label>
            <DateField id="meeting-date" value={date} onChange={setDate} max={todayIso()} className="w-full" />
          </div>
          <div className="flex items-end gap-3 pb-1">
            <Switch id="canceled" checked={canceled} onCheckedChange={setCanceled} />
            <Label htmlFor="canceled">Não houve reunião</Label>
          </div>
        </div>

        {canceled ? (
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">Motivo</Label>
            <Input id="cancel-reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Ex.: feriado, recesso, chuva" />
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <Label>Ministrante</Label>
              <MemberSelect value={speaker} onChange={(v) => setSpeaker(v)} placeholder="Escolher quem ministrou" clearable={false} />
            </div>

            <div className="space-y-2">
              <Label>Lição</Label>
              <div className="flex gap-2">
                {(
                  [
                    ["church", "Lição da igreja"],
                    ["other", "Outro tema"],
                  ] as const
                ).map(([value, label]) => (
                  <Button key={value} type="button" size="sm" variant={lessonMode === value ? "default" : "outline"} onClick={() => setLessonMode(value)}>
                    {label}
                  </Button>
                ))}
              </div>
              {lessonMode === "church" ? (
                <SelectField
                  value={lessonId}
                  onChange={setLessonId}
                  placeholder={(options.data?.lessons.length ?? 0) ? "Escolher a lição" : "Nenhuma lição cadastrada"}
                  options={(options.data?.lessons ?? []).map((l) => ({ value: l.id, label: l.title }))}
                />
              ) : (
                <Input value={otherTopic} onChange={(e) => setOtherTopic(e.target.value)} placeholder="Tema da reunião" maxLength={255} />
              )}
            </div>

            <div className="space-y-2">
              <Label>Presença de Deus</Label>
              <div className="flex gap-2">
                {GOD_PRESENCE.map((g) => (
                  <button
                    key={g.value}
                    type="button"
                    title={g.label}
                    aria-label={g.label}
                    aria-pressed={god === g.value}
                    onClick={() => setGod(god === g.value ? null : g.value)}
                    className={cn(
                      "flex h-12 w-14 items-center justify-center rounded-lg border text-2xl transition",
                      god === g.value ? "border-primary bg-primary/10 ring-2 ring-primary/40" : "hover:bg-muted",
                    )}
                  >
                    {g.emoji}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="happenings">Acontecimentos</Label>
              <Textarea id="happenings" rows={3} value={happenings} onChange={(e) => setHappenings(e.target.value)} placeholder="Testemunhos, pedidos, outros" />
            </div>

            <div className="space-y-2">
              <Label>Foto da reunião</Label>
              <div className="flex flex-wrap items-center gap-3">
                {existing.data?.photoUrl && !photo && (
                  <span className="inline-flex items-center gap-2">
                    <img src={existing.data.photoUrl} alt="Foto da reunião" className="h-16 w-16 rounded-md object-cover" />
                    <IconButton icon={Trash2} label="Remover foto" variant="ghost" size="icon" onClick={() => removePhoto.mutate()} type="button" />
                  </span>
                )}
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
                <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => fileRef.current?.click()}>
                  <Camera className="h-4 w-4" aria-hidden="true" /> {photo ? photo.name : "Anexar foto"}
                </Button>
                {photo && <IconButton icon={X} label="Tirar foto escolhida" variant="ghost" size="icon" type="button" onClick={() => setPhoto(null)} />}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Switch id="supervisor-visit" checked={supervisorVisit} onCheckedChange={setSupervisorVisit} />
              <Label htmlFor="supervisor-visit">Houve visita da supervisão</Label>
            </div>

            <section className="space-y-3 rounded-lg border p-3" aria-label="Presença">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Presença <span className="font-normal text-muted-foreground">({present.size} de {roster.length})</span>
                </h2>
                <div className="flex items-center gap-1">
                <IconButton
                  icon={ScanFace}
                  label={canUseFace ? "Marcar presença pelo rosto" : "Reconhecer pelo rosto exige permissão para editar Pessoas. Marque a presença na lista."}
                  variant="outline"
                  type="button"
                  disabled={!canUseFace || roster.length === 0}
                  onClick={() => setFaceOpen(true)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="gap-2"
                  onClick={() => setPresent(allMarked ? new Set() : new Set(roster.map((p) => p.memberId)))}
                >
                  <CheckCheck className="h-4 w-4" aria-hidden="true" /> {allMarked ? "Limpar" : "Marcar todos"}
                </Button>
                </div>
              </div>
              {roster.length === 0 ? (
                <p className="text-sm text-muted-foreground">A célula ainda não tem participantes. Adicione na ficha da célula.</p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {roster.map((p) => {
                    const on = present.has(p.memberId);
                    return (
                      <li key={p.memberId}>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(p.memberId)}
                          className={cn(
                            "flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-left text-sm transition",
                            on ? "border-emerald-500 bg-emerald-50 text-emerald-900" : "hover:bg-muted",
                          )}
                        >
                          <span
                            className={cn(
                              "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs",
                              on ? "border-emerald-600 bg-emerald-600 text-white" : "border-muted-foreground/40",
                            )}
                          >
                            {on ? "✓" : ""}
                          </span>
                          <span className="truncate">{p.name}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="space-y-3 rounded-lg border p-3" aria-label="Visitantes">
              <h2 className="text-sm font-semibold">Visitantes</h2>
              {visitors.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {visitors.map((v) => (
                    <li key={v.memberId} className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-sm">
                      {v.name}
                      <button
                        type="button"
                        aria-label={`Tirar ${v.name}`}
                        title="Tirar"
                        onClick={() => setVisitors((prev) => prev.filter((x) => x.memberId !== v.memberId))}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <MemberSelect
                value={null}
                onChange={(memberId, m) => {
                  if (!memberId || visitors.some((v) => v.memberId === memberId)) return;
                  setVisitors((prev) => [...prev, { memberId, name: m?.name ?? "Visitante" }]);
                }}
                excludeIds={[...roster.map((r) => r.memberId), ...visitors.map((v) => v.memberId)]}
                placeholder="Visitante já cadastrado"
              />
              {newVisitors.map((v, i) => (
                <div key={i} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_11rem_auto]">
                  <Input
                    aria-label="Nome do visitante"
                    placeholder="Nome do visitante"
                    value={v.fullName}
                    onChange={(e) => setNewVisitors((prev) => prev.map((x, j) => (j === i ? { ...x, fullName: e.target.value } : x)))}
                  />
                  <PhoneField
                    aria-label="Telefone do visitante"
                    value={v.phone}
                    onChange={(phone: string) => setNewVisitors((prev) => prev.map((x, j) => (j === i ? { ...x, phone } : x)))}
                    className="col-span-2 sm:col-span-1 sm:order-none"
                  />
                  {hasDecisions && (
                    <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-3">
                      <Switch
                        checked={v.decided}
                        onCheckedChange={(on) => setNewVisitors((prev) => prev.map((x, j) => (j === i ? { ...x, decided: on } : x)))}
                        aria-label={`${v.fullName || "Visitante"} decidiu por Cristo`}
                      />
                      Decidiu por Cristo
                    </label>
                  )}
                  <IconButton
                    icon={Trash2}
                    label="Tirar visitante"
                    variant="ghost"
                    size="icon"
                    type="button"
                    onClick={() => setNewVisitors((prev) => prev.filter((_, j) => j !== i))}
                  />
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setNewVisitors((p) => [...p, { fullName: "", phone: "", decided: false }])}>
                <UserPlus className="h-4 w-4" aria-hidden="true" /> Visitante novo
              </Button>
            </section>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <Switch id="decisions" checked={hasDecisions} onCheckedChange={setHasDecisions} />
                  <Label htmlFor="decisions">Houve decisões por Cristo</Label>
                </div>
                {hasDecisions && (
                  <Input
                    aria-label="Quantas decisões"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={9999}
                    value={decisions}
                    onChange={(e) => setDecisions(e.target.value)}
                    className="w-28"
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="offering">Oferta da célula</Label>
                <MoneyInput id="offering" value={offering} onChange={setOffering} />
              </div>
            </div>
            {hasDecisions && (
              <section className="space-y-2 rounded-lg border p-3" aria-label="Quem decidiu">
                <h2 className="text-sm font-semibold">
                  Quem decidiu <span className="font-normal text-muted-foreground">(vira item na Consolidação)</span>
                </h2>
                {[...roster.filter((p) => present.has(p.memberId)), ...visitors].length === 0 && newVisitors.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Marque a presença ou adicione visitantes para escolher quem decidiu.</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {[...roster.filter((p) => present.has(p.memberId)), ...visitors].map((p) => {
                      const on = decided.has(p.memberId);
                      return (
                        <li key={p.memberId}>
                          <button
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                              setDecided((prev) => {
                                const n = new Set(prev);
                                if (n.has(p.memberId)) n.delete(p.memberId);
                                else n.add(p.memberId);
                                return n;
                              })
                            }
                            className={cn("min-h-9 rounded-full border px-3 text-sm", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                          >
                            {p.name}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}

        {error && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          {editing ? (
            <Button type="button" variant="ghost" className="gap-2 text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Excluir reunião
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => navigate(`/celulas/${id}`)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending} className="gap-2">
              {save.isPending ? "Salvando…" : "Salvar"}
            </Button>
          </div>
        </div>
      </form>
      <FaceIdentifyDialog
        open={faceOpen}
        onOpenChange={setFaceOpen}
        title="Presença pelo rosto"
        description="Só reconhece quem participa desta célula. A câmera roda neste aparelho; nenhuma imagem é guardada."
        candidates={roster.map((p) => p.memberId)}
        continuous
        onIdentified={onIdentified}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Excluir esta reunião?"
        description="A frequência e as presenças desta data serão apagadas."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => remove.mutateAsync()}
      />
    </PageShell>
  );
}
