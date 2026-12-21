import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Expand, Loader2, ScanFace, ShieldAlert, Shrink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageShell, EmptyState, PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { faceCheckin, fetchCheckinEvents, fetchEventRegistrations } from "@/features/checkin/api/checkin-api";
import { formatEventDate } from "@/features/events/lib/format";
import { cn } from "@/lib/utils";
import { SelectField } from "../shared/SelectField";
import { FaceIdentifyPanel, type IdentifiedMember } from "./FaceIdentifyPanel";

interface Recent {
  id: string;
  name: string;
  photoUrl?: string | null;
  at: Date;
  note: string;
}

/** `/pessoas/presenca-rosto`: quiosque de presença por rosto, tela cheia, modo contínuo. */
export default function FacePresencePage() {
  const perms = usePermissions();
  const allowed = perms.can("MEMBERS", "EDIT") && perms.can("CHECKIN", "EDIT");
  const qc = useQueryClient();
  const [eventId, setEventId] = useState("");
  const [recent, setRecent] = useState<Recent[]>([]);
  const [full, setFull] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const events = useQuery({ queryKey: ["checkin-events", "all"], queryFn: () => fetchCheckinEvents("all"), enabled: allowed });
  const withRegs = (events.data ?? []).filter((e) => e.registrations > 0);
  const event = withRegs.find((e) => e.id === eventId) ?? null;

  const regs = useQuery({
    queryKey: ["checkin-registrations", eventId],
    queryFn: () => fetchEventRegistrations(eventId),
    enabled: allowed && !!eventId,
  });
  const candidates = Array.from(new Set((regs.data ?? []).map((r) => r.memberId).filter((v): v is string => !!v)));
  const checkedIn = (regs.data ?? []).filter((r) => r.checkedInAt).length;

  // Evento do dia primeiro; senão o primeiro com inscrições.
  useEffect(() => {
    if (!eventId && withRegs.length) setEventId(withRegs[0].id);
  }, [eventId, withRegs]);

  const onIdentified = useCallback(
    async (m: IdentifiedMember, info: { confirmed: boolean }) => {
      const r = await faceCheckin(eventId, { memberId: m.id, score: m.score, confirmed: info.confirmed });
      setRecent((list) => [
        { id: m.id + String(Date.now()), name: m.name, photoUrl: m.photoUrl, at: new Date(), note: r.alreadyCheckedIn ? "já tinha entrado" : "presença registrada" },
        ...list.slice(0, 19),
      ]);
      void qc.invalidateQueries({ queryKey: ["checkin-registrations", eventId] });
    },
    [eventId, qc],
  );

  useEffect(() => {
    const h = () => setFull(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const body = (
    <div ref={rootRef} className={cn("space-y-4 bg-background", full && "min-h-screen overflow-y-auto p-4")}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full max-w-md space-y-1">
          <label className="text-xs text-muted-foreground" htmlFor="presenca-evento">
            Evento
          </label>
          <SelectField
            value={eventId}
            onChange={setEventId}
            placeholder="Escolha o evento"
            options={withRegs.map((e) => ({ value: e.id, label: `${e.title} · ${formatEventDate(e.date)}` }))}
          />
        </div>
        <div className="flex items-center gap-3">
          {event && (
            <p className="text-sm tabular-nums" title="Inscrições com presença">
              <strong className="text-green-600">{checkedIn}</strong> / {regs.data?.length ?? event.registrations}
            </p>
          )}
          <Button variant="outline" size="icon" onClick={toggleFull} title={full ? "Sair da tela cheia" : "Tela cheia"} aria-label={full ? "Sair da tela cheia" : "Tela cheia"}>
            {full ? <Shrink className="h-4 w-4" aria-hidden="true" /> : <Expand className="h-4 w-4" aria-hidden="true" />}
          </Button>
        </div>
      </div>

      {events.isLoading || regs.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Carregando…
        </p>
      ) : withRegs.length === 0 ? (
        <EmptyState icon={ScanFace} compact title="Nenhum evento com inscrições" description="O quiosque funciona com eventos que têm inscritos ligados a pessoas." />
      ) : !eventId ? null : candidates.length === 0 ? (
        <EmptyState icon={ScanFace} compact title="Nenhum inscrito ligado a uma pessoa" description="Ligue as inscrições às fichas de Pessoas para reconhecer pelo rosto." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          {/* A chave remonta o painel ao trocar de evento (nova lista de candidatos). */}
          <FaceIdentifyPanel key={eventId} continuous candidates={candidates} onIdentified={onIdentified} />
          <div className="space-y-2">
            <h2 className="text-sm font-medium text-muted-foreground">Últimos reconhecidos</h2>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ninguém ainda.</p>
            ) : (
              <ul className="divide-y rounded-xl border bg-card">
                {recent.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-3 py-2">
                    <PersonAvatar name={r.name} photoUrl={r.photoUrl} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.name}</p>
                      <p className="text-xs text-muted-foreground">{r.note}</p>
                    </div>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <CheckCircle2 className="h-3.5 w-3.5 text-green-600" aria-hidden="true" />
                      {r.at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <PageShell title="Presença por rosto" description="Quiosque: o rosto reconhecido marca a presença no evento." icon={ScanFace} back={{ to: "/pessoas", label: "Membros" }}>
      {allowed ? body : <EmptyState icon={ShieldAlert} title="Sem permissão" description="É preciso poder editar Pessoas e fazer check-in." />}
    </PageShell>
  );
}
