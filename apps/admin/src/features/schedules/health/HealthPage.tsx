import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Grid3x3, XOctagon } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { EmptyState, FilterBar, IconButton, PageShell, StatGrid, StatusBadge, type StatusTone } from "@/components/kit";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { toDateInputValue } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/api";
import { opsApi } from "../shared/ops-api";
import { SCHEDULES_KEY } from "../shared/labels";
import { schedulesApi } from "../shared/api";
import type { HealthEvent, HealthLevel } from "../shared/ops-types";

const LEVEL: Record<HealthLevel, { label: string; tone: StatusTone; icon: typeof CheckCircle2 }> = {
  OK: { label: "Em dia", tone: "success", icon: CheckCircle2 },
  WARNING: { label: "Atenção", tone: "warning", icon: AlertTriangle },
  CRITICAL: { label: "Vagas faltando", tone: "danger", icon: XOctagon },
};
const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

function EventCard({ e, onMount }: { e: HealthEvent; onMount: () => void }) {
  const [open, setOpen] = useState(e.level === "CRITICAL");
  const L = LEVEL[e.level];
  const c = e.counts;
  const chips = [
    c.belowMin && `${c.belowMin} função(ões) abaixo do mínimo`,
    c.pending && `${c.pending} sem resposta`,
    c.notNotified && `${c.notNotified} não notificado(s)`,
    c.declined && `${c.declined} recusa(s)`,
    c.swapRequested && `${c.swapRequested} troca(s)`,
    c.conflicts && `${c.conflicts} conflito(s)`,
  ].filter(Boolean) as string[];
  return (
    <Card>
      <CardContent className="p-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open}>
            {open ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">
                {br(e.date)} {e.time} · {e.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {e.ministryName}
                {chips.length ? ` · ${chips.join(" · ")}` : ""}
              </span>
            </span>
          </button>
          <StatusBadge label={L.label} tone={L.tone} icon={L.icon} />
          <IconButton icon={Grid3x3} label="Abrir a escala deste evento" onClick={onMount} />
        </div>
        {open && (
          <ul className="mt-2 space-y-1 border-t pt-2 text-sm">
            {e.issues.length === 0 && <li className="text-muted-foreground">Nada a resolver.</li>}
            {e.issues.map((i, k) => (
              <li key={k} className="flex items-start gap-2">
                {i.severity === "CRITICAL" ? (
                  <XOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-label="Crítico" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Atenção" />
                )}
                <span>{i.message}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function HealthPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = toDateInputValue(new Date());
  const ministryId = params.get("ministerio") ?? "";
  const from = params.get("de") ?? today;
  const to = params.get("ate") ?? toDateInputValue(new Date(Date.now() + 30 * 86400000));
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const q = useQuery({
    queryKey: [...SCHEDULES_KEY, "health", ministryId, from, to],
    queryFn: () => opsApi.health({ ministryId, from, to }),
  });
  const d = q.data;
  const worst = [...(d?.events ?? [])].sort((a, b) => ({ CRITICAL: 0, WARNING: 1, OK: 2 })[a.level] - ({ CRITICAL: 0, WARNING: 1, OK: 2 })[b.level]);

  return (
    <PageShell title="Saúde da escala" icon={Activity} back={{ to: "/escalas", label: "Escalas" }} description="O que ainda precisa ser resolvido nos próximos eventos.">
      <FilterBar
        selects={[
          {
            key: "ministerio",
            label: "Ministério",
            value: ministryId,
            options: (ministries.data ?? []).map((m) => ({ value: m.id, label: m.name })),
            onChange: (v) => set("ministerio", v),
          },
        ]}
        period={{ value: { from, to }, onChange: (r) => { set("de", r.from); set("ate", r.to); } }}
      />
      <StatGrid
        loading={q.isLoading}
        items={[
          { title: "Eventos", value: String(d?.summary.events ?? 0), icon: Activity },
          { title: "Com vaga faltando", value: String(d?.summary.critical ?? 0), icon: XOctagon, iconColor: "bg-red-100 text-red-700" },
          { title: "Pedem atenção", value: String(d?.summary.warning ?? 0), icon: AlertTriangle, iconColor: "bg-amber-100 text-amber-700" },
          { title: "Em dia", value: String(d?.summary.ok ?? 0), icon: CheckCircle2, iconColor: "bg-emerald-100 text-emerald-700" },
        ]}
      />
      {d && d.byMinistry.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {d.byMinistry.map((m) => (
            <button key={m.ministryId} type="button" onClick={() => set("ministerio", m.ministryId === ministryId ? "" : m.ministryId)} className="rounded-full">
              <StatusBadge label={`${m.name}: ${m.issues} ponto(s)`} tone={LEVEL[m.level].tone} icon={LEVEL[m.level].icon} />
            </button>
          ))}
        </div>
      )}
      {q.isLoading && <Skeleton className="h-32" />}
      {q.error && <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(q.error)} />}
      {d && worst.length === 0 && <EmptyState icon={CheckCircle2} title="Nenhum evento com escala no período" description="Crie eventos e monte as escalas para acompanhar aqui." />}
      <div className="space-y-2">
        {worst.map((e) => (
          <EventCard key={e.scheduleId} e={e} onMount={() => nav(`/escalas/montar?ministerio=${e.ministryId}&eventos=${e.eventId}`)} />
        ))}
      </div>
    </PageShell>
  );
}
