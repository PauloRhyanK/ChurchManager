import { useQuery } from "@tanstack/react-query";
import { Check, CircleSlash, Minus, UsersRound, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { DateField, EmptyState, StatGrid } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { cellsApi } from "../shared/cells-api";
import { addDaysIso, todayIso } from "../shared/helpers";
import { cellKeys, type GridPerson } from "../shared/types";

const RANGES = [
  { label: "4 semanas", days: 28 },
  { label: "12 semanas", days: 84 },
  { label: "6 meses", days: 182 },
];

const ROLE_LABEL: Record<GridPerson["role"], string | null> = {
  LEADER: "Líder",
  ASSISTANT: "Auxiliar",
  PARTICIPANT: null,
  FORMER: "Ex-participante",
};

function Mark({ value }: { value: boolean | null | undefined }) {
  if (value === true)
    return (
      <span title="Presente" className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white">
        <Check className="h-3.5 w-3.5" aria-label="Presente" />
      </span>
    );
  if (value === false)
    return (
      <span title="Faltou" className="mx-auto flex h-6 w-6 items-center justify-center rounded-full border border-rose-300 text-rose-500">
        <X className="h-3.5 w-3.5" aria-label="Faltou" />
      </span>
    );
  return <Minus className="mx-auto h-3.5 w-3.5 text-muted-foreground/50" aria-label="Sem registro" />;
}

/** Grade de frequência: pessoas × reuniões, assiduidade em barra, visitantes por reunião. */
export function AttendanceGrid({ cellId, canEdit }: { cellId: string; canEdit: boolean }) {
  const [to, setTo] = useState(todayIso());
  const [from, setFrom] = useState(addDaysIso(todayIso(), -84));
  const grid = useQuery({ queryKey: cellKeys.grid(cellId, from, to), queryFn: () => cellsApi.grid(cellId, from, to) });
  const g = grid.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Período rápido">
          {RANGES.map((r) => (
            <Button
              key={r.days}
              type="button"
              size="sm"
              variant={from === addDaysIso(to, -r.days) ? "default" : "outline"}
              onClick={() => setFrom(addDaysIso(to, -r.days))}
            >
              {r.label}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          De <DateField value={from} onChange={setFrom} max={to} className="w-40" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          até <DateField value={to} onChange={setTo} min={from} max={todayIso()} className="w-40" />
        </label>
      </div>

      {grid.isLoading ? (
        <Skeleton className="h-56 w-full" />
      ) : grid.isError || !g ? (
        <EmptyState title="Não foi possível carregar a frequência" description={getApiErrorMessage(grid.error)} />
      ) : g.meetings.length === 0 ? (
        <EmptyState
          title="Nenhuma reunião no período"
          description="Lance a frequência da semana para ver a grade."
          icon={UsersRound}
          compact
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-max border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="sticky left-0 z-10 min-w-40 bg-muted px-3 py-2 text-left font-medium">Pessoa</th>
                  {g.meetings.map((m) => (
                    <th key={m.id} className="px-2 py-2 text-center font-medium">
                      {canEdit ? (
                        <Link
                          to={`/celulas/${cellId}/frequencia/${m.id}`}
                          className="underline-offset-2 hover:underline"
                          title={`Editar reunião de ${formatDate(m.date)}`}
                        >
                          {formatDate(m.date, "dayMonth")}
                        </Link>
                      ) : (
                        formatDate(m.date, "dayMonth")
                      )}
                      {m.canceled && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="block text-xs font-normal text-muted-foreground">
                              <CircleSlash className="mx-auto h-3.5 w-3.5" aria-label="Não houve reunião" />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>Não houve reunião{m.cancelReason ? `: ${m.cancelReason}` : ""}</TooltipContent>
                        </Tooltip>
                      )}
                    </th>
                  ))}
                  <th className="min-w-36 px-3 py-2 text-left font-medium">Assiduidade</th>
                </tr>
              </thead>
              <tbody>
                {g.people.map((p) => (
                  <tr key={p.memberId} className="border-b last:border-0">
                    <td className="sticky left-0 z-10 bg-background px-3 py-2">
                      <span className={cn("block max-w-48 truncate font-medium", p.role === "FORMER" && "text-muted-foreground")}>{p.name}</span>
                      {ROLE_LABEL[p.role] && <span className="text-xs text-muted-foreground">{ROLE_LABEL[p.role]}</span>}
                    </td>
                    {g.meetings.map((m) => (
                      <td key={m.id} className="px-2 py-2">
                        <Mark value={m.canceled ? null : p.marks[m.id]} />
                      </td>
                    ))}
                    <td className="px-3 py-2">
                      {p.percent === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex items-center gap-2" title={`${p.presentCount} de ${p.eligibleCount} reuniões`}>
                          <div className="h-2 w-20 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${p.percent}% de presença`}>
                            <div
                              className={cn("h-full", p.percent >= 75 ? "bg-emerald-500" : p.percent >= 50 ? "bg-amber-500" : "bg-rose-500")}
                              style={{ width: `${p.percent}%` }}
                            />
                          </div>
                          <span className="w-9 text-right tabular-nums">{p.percent}%</span>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/40">
                  <th className="sticky left-0 z-10 bg-muted px-3 py-2 text-left font-medium">Visitantes</th>
                  {g.meetings.map((m) => (
                    <td key={m.id} className="px-2 py-2 text-center tabular-nums">
                      {m.canceled ? (
                        "—"
                      ) : m.visitorsCount > 0 ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-help font-medium">{m.visitorsCount}</span>
                          </TooltipTrigger>
                          <TooltipContent>{m.visitors.join(", ")}</TooltipContent>
                        </Tooltip>
                      ) : (
                        0
                      )}
                    </td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <StatGrid
            columns={4}
            items={[
              { title: "Reuniões", value: String(g.totals.meetingsHeld), icon: UsersRound, hint: `${g.totals.meetingsCanceled} sem reunião no período.` },
              { title: "Presentes (média)", value: String(g.totals.averagePresent).replace(".", ","), icon: Check },
              { title: "Visitantes (média)", value: String(g.totals.averageVisitors).replace(".", ","), icon: UsersRound, iconColor: "bg-amber-100 text-amber-700" },
              { title: "Visitantes no período", value: String(g.totals.totalVisitors), icon: UsersRound, iconColor: "bg-sky-100 text-sky-700" },
            ]}
          />
        </>
      )}
    </div>
  );
}
