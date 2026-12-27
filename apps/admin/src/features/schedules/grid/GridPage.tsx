import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, Eraser, Pencil, Plus, Send, Users, Wand2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, IconButton, PageShell } from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { schedulesApi } from "../shared/api";
import { SlotsSheet } from "../shared/SlotsSheet";
import { SCHEDULES_KEY, VOLUNTEERING_STATUS, WEEKDAYS_SHORT } from "../shared/labels";
import type { Candidate, EventMinistry, GridData, GridVolunteer, NotifyResult, Warning } from "../shared/types";
import { AutoDialog } from "./AutoDialog";
import { CandidateDialog } from "./CandidateDialog";
import { TeamDialog } from "./TeamDialog";
import { NotifyResultDialog } from "./NotifyResultDialog";

const DOT: Record<string, string> = {
  neutral: "bg-slate-400",
  warning: "bg-amber-500",
  success: "bg-emerald-500",
  danger: "bg-red-500",
  info: "bg-sky-500",
  primary: "bg-primary",
};

/** Quem recusou não ocupa a vaga. */
const holding = (c: { volunteers: GridVolunteer[] }) => c.volunteers.filter((v) => v.status !== "DECLINED").length;

const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const weekday = (d: string) => WEEKDAYS_SHORT[new Date(`${d}T12:00:00`).getDay()];

function Chip({ v, canEdit, onRemove }: { v: GridVolunteer; canEdit: boolean; onRemove: (v: GridVolunteer) => void }) {
  const st = VOLUNTEERING_STATUS[v.status];
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border bg-background py-0.5 pl-2 pr-1 text-xs",
        v.warnings.length > 0 && "border-amber-400",
      )}
      title={`${st.label}${v.warnings.length ? " · escalado com aviso" : ""}`}
    >
      <span className={cn("h-2 w-2 shrink-0 rounded-full", DOT[st.tone])} aria-hidden="true" />
      <span className="truncate">{v.name}</span>
      {v.warnings.length > 0 && <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" aria-label="Escalado com aviso" />}
      <span className="sr-only">{st.label}</span>
      {canEdit && (
        <button
          type="button"
          onClick={() => onRemove(v)}
          aria-label={`Remover ${v.name}`}
          className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/** Grade de montagem: colunas = eventos, linhas = funções do ministério. Tudo salva na hora. */
export default function GridPage() {
  const { can } = usePermissions();
  const canEdit = can("SCHEDULES", "EDIT");
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const ministryId = params.get("ministerio") ?? "";
  const eventIds = useMemo(() => (params.get("eventos") ?? "").split(",").filter(Boolean), [params]);

  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const grid = useQuery({
    queryKey: [...SCHEDULES_KEY, "grid", ministryId, eventIds.join(",")],
    queryFn: () => schedulesApi.grid(ministryId, eventIds),
    enabled: !!ministryId && eventIds.length > 0,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY });

  const [picker, setPicker] = useState<{ slotId: string; title: string } | null>(null);
  const [confirmAssign, setConfirmAssign] = useState<{ slotId: string; candidate: Candidate; warnings: Warning[] } | null>(null);
  const [removing, setRemoving] = useState<GridVolunteer | null>(null);
  const [slotsFor, setSlotsFor] = useState<{ event: GridData["events"][number] } | null>(null);
  const [askNotify, setAskNotify] = useState(false);
  const [askClear, setAskClear] = useState(false);
  const [askAuto, setAskAuto] = useState(false);
  const [askTeam, setAskTeam] = useState(false);
  const [result, setResult] = useState<NotifyResult | null>(null);

  const assign = async (slotId: string, c: Candidate, confirm: boolean, addRole: boolean) => {
    try {
      const r = await schedulesApi.assign({ slotId, memberId: c.memberId, confirm, addRole });
      if ("needsConfirmation" in r) {
        setConfirmAssign({ slotId, candidate: c, warnings: r.warnings });
        return;
      }
      setPicker(null);
      setConfirmAssign(null);
      await refresh();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    }
  };

  const removeMut = useMutation({
    mutationFn: ({ v, notify }: { v: GridVolunteer; notify: boolean }) => schedulesApi.removeVolunteering(v.id, notify),
    onSuccess: refresh,
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const onRemove = (v: GridVolunteer) => (v.status === "NOT_NOTIFIED" ? removeMut.mutate({ v, notify: false }) : setRemoving(v));

  const notNotified = useMemo(
    () => (grid.data?.events ?? []).reduce((a, e) => a + Object.values(e.cells).reduce((b, c) => b + c.volunteers.filter((v) => v.status === "NOT_NOTIFIED").length, 0), 0),
    [grid.data],
  );

  const changeMinistry = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("ministerio", id);
    setParams(next, { replace: true });
  };

  const eventMinistry = (e: GridData["events"][number]): EventMinistry | null =>
    e.scheduleId
      ? {
          ministryId,
          name: grid.data?.ministry.name ?? "",
          scheduleId: e.scheduleId,
          needed: 0,
          filled: 0,
          notNotified: 0,
          notifiedAt: e.notifiedAt,
          slots: Object.entries(e.cells).map(([roleId, c]) => ({
            slotId: c.slotId,
            roleId,
            roleName: grid.data?.rows.find((r) => r.roleId === roleId)?.name ?? "",
            min: c.min,
            max: c.max,
            filled: holding(c),
          })),
        }
      : null;

  const missing = !ministryId || eventIds.length === 0;

  return (
    <PageShell
      title="Montar escala"
      description="Escolha quem serve em cada função. As mudanças salvam sozinhas; o voluntário só é avisado ao notificar."
      back={{ to: "/escalas", label: "Escalas" }}
      actions={
        canEdit &&
        grid.data && (
          <>
            <IconButton icon={Wand2} label="Gerar escala automática" variant="outline" onClick={() => setAskAuto(true)} />
            <IconButton icon={Users} label="Escalar um time" variant="outline" onClick={() => setAskTeam(true)} />
            <IconButton icon={Activity} label="Saúde da escala" variant="outline" onClick={() => nav(`/escalas/saude?ministerio=${ministryId}`)} />
            <IconButton icon={Eraser} label="Limpar escala (só quem não foi notificado)" variant="outline" disabled={notNotified === 0} onClick={() => setAskClear(true)} />
            <Button onClick={() => setAskNotify(true)} disabled={notNotified === 0}>
              <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Notificar{notNotified ? ` (${notNotified})` : ""}
            </Button>
          </>
        )
      }
    >
      {missing ? (
        <EmptyState title="Escolha eventos para montar" description="Volte à lista de escalas e use o ícone de grade em um evento." />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">Ministério</span>
            <Select value={ministryId} onValueChange={changeMinistry}>
              <SelectTrigger className="w-56" aria-label="Ministério">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(ministries.data ?? []).map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {grid.data?.settings.autoConfirm && <span className="text-xs text-muted-foreground">Autoconfirmação ligada: ao notificar, já fica confirmado.</span>}
          </div>

          {grid.isLoading ? (
            <Skeleton className="h-64" />
          ) : grid.error ? (
            <EmptyState title="Não foi possível carregar a grade" description={getApiErrorMessage(grid.error)} />
          ) : grid.data && grid.data.rows.length === 0 ? (
            <div className="space-y-3">
              <EmptyState title="Este ministério ainda não tem funções nesses eventos" description="Defina as funções e as vagas pelo lápis da coluna." />
              <div className="flex flex-wrap justify-center gap-2">
                {canEdit &&
                  grid.data.events.map((e) => (
                    <Button key={e.id} variant="outline" size="sm" onClick={() => setSlotsFor({ event: e })}>
                      <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Funções de {br(e.date)}
                    </Button>
                  ))}
              </div>
            </div>
          ) : (
            grid.data && (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40">
                      <th className="sticky left-0 z-10 min-w-36 bg-muted px-3 py-2 text-left font-medium">Função</th>
                      {grid.data.events.map((e) => (
                        <th key={e.id} className="min-w-52 px-3 py-2 text-left align-top font-medium">
                          <div className="flex items-start justify-between gap-1">
                            <div className="min-w-0">
                              <p className="truncate">{e.name}</p>
                              <p className="text-xs font-normal text-muted-foreground">
                                {weekday(e.date)}, {br(e.date)} · {e.time}
                              </p>
                            </div>
                            {canEdit && <IconButton icon={Pencil} label="Editar funções" className="h-7 w-7" onClick={() => setSlotsFor({ event: e })} />}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {grid.data.rows.map((row) => (
                      <tr key={row.roleId} className="border-b last:border-0">
                        <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left align-top font-medium">
                          {row.name}
                          {row.areaName && <span className="block text-xs font-normal text-muted-foreground">{row.areaName}</span>}
                        </th>
                        {grid.data.events.map((e) => {
                          const cell = e.cells[row.roleId];
                          return (
                            <td key={e.id} className="px-3 py-2 align-top">
                              {!cell ? (
                                <span className="text-xs text-muted-foreground">—</span>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {cell.volunteers.map((v) => (
                                    <Chip key={v.id} v={v} canEdit={canEdit} onRemove={onRemove} />
                                  ))}
                                  {canEdit && holding(cell) < cell.max && (
                                    <IconButton
                                      icon={Plus}
                                      label={`Escalar em ${row.name}`}
                                      variant="outline"
                                      className="h-7 w-7"
                                      onClick={() => setPicker({ slotId: cell.slotId, title: `${row.name} · ${e.name} (${br(e.date)})` })}
                                    />
                                  )}
                                  {holding(cell) < cell.min && (
                                    <span className="text-xs text-amber-700" title="Abaixo do mínimo">
                                      faltam {cell.min - holding(cell)}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      )}

      <CandidateDialog
        slotId={picker?.slotId ?? null}
        title={picker?.title ?? ""}
        onClose={() => setPicker(null)}
        onPick={(c) => picker && assign(picker.slotId, c, false, false)}
      />

      <AlertDialog open={!!confirmAssign} onOpenChange={(o) => !o && setConfirmAssign(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Escalar mesmo assim?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{confirmAssign?.candidate.name}:</p>
                <ul className="list-disc pl-5">
                  {confirmAssign?.warnings.map((w) => (
                    <li key={w.code}>{w.message}</li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:flex-wrap">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            {confirmAssign?.warnings.some((w) => w.code === "NO_ROLE") && (
              <Button variant="outline" onClick={() => confirmAssign && assign(confirmAssign.slotId, confirmAssign.candidate, true, true)}>
                Escalar e cadastrar a função
              </Button>
            )}
            <AlertDialogAction onClick={() => confirmAssign && assign(confirmAssign.slotId, confirmAssign.candidate, true, false)}>
              Escalar mesmo assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Notificar {removing?.name} da remoção?</AlertDialogTitle>
            <AlertDialogDescription>Ele já tinha sido avisado desta escala. Podemos mandar um e-mail dizendo que foi retirado.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:flex-wrap">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button variant="outline" onClick={() => { if (removing) removeMut.mutate({ v: removing, notify: false }); setRemoving(null); }}>
              Remover sem avisar
            </Button>
            <AlertDialogAction onClick={() => { if (removing) removeMut.mutate({ v: removing, notify: true }); setRemoving(null); }}>
              Remover e avisar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ConfirmDialog
        open={askNotify}
        onOpenChange={setAskNotify}
        title={`Notificar ${notNotified} voluntário(s)?`}
        description="Quem tem e-mail recebe o aviso agora. Depois você pode chamar os demais pelo WhatsApp."
        confirmLabel="Notificar"
        onConfirm={async () => {
          const r = await schedulesApi.notify(ministryId, eventIds);
          setResult(r);
          await refresh();
        }}
      />
      <ConfirmDialog
        open={askClear}
        onOpenChange={setAskClear}
        title="Limpar a escala?"
        description="Remove só quem ainda não foi notificado. Quem já foi avisado continua."
        confirmLabel="Limpar"
        destructive
        onConfirm={async () => {
          const r = await schedulesApi.clear(ministryId, eventIds);
          toast.success(`${r.removed} removido(s).`);
          await refresh();
        }}
      />
      <NotifyResultDialog result={result} onClose={() => setResult(null)} />
      <AutoDialog open={askAuto} onOpenChange={setAskAuto} ministryId={ministryId} eventIds={eventIds} onDone={refresh} />
      <TeamDialog
        open={askTeam}
        onOpenChange={setAskTeam}
        ministryId={ministryId}
        events={(grid.data?.events ?? []).map((e) => ({ id: e.id, name: e.name, date: e.date, time: e.time, scheduleId: e.scheduleId }))}
        onDone={refresh}
      />
      {slotsFor && grid.data && (
        <SlotsSheet
          eventId={slotsFor.event.id}
          ministryId={ministryId}
          ministryName={grid.data.ministry.name}
          current={eventMinistry(slotsFor.event)}
          inSeries={!!slotsFor.event.seriesId}
          open
          onClose={() => setSlotsFor(null)}
        />
      )}
    </PageShell>
  );
}
