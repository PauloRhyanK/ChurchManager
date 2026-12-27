import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addDaysIso, todayIso } from "../shared/helpers";
import { PLANNING_TYPES, type CalendarItem } from "../shared/types";
import { KIND_COLOR, KIND_LABEL, itemColor, monthWindow, shiftMonth } from "./calendar-utils";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEK = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function timeLabel(it: CalendarItem) {
  if (it.allDay || !it.startTime) return "Dia inteiro";
  return it.endTime ? `${it.startTime}–${it.endTime}` : it.startTime;
}

export interface MonthCalendarProps {
  month: string;
  onMonthChange: (month: string) => void;
  items: CalendarItem[];
  loading?: boolean;
  showCell?: boolean;
  onItemClick?: (item: CalendarItem) => void;
  onDayClick?: (date: string) => void;
}

/** Calendário do mês: grade no computador e lista por dia no celular. */
export function MonthCalendar({ month, onMonthChange, items, loading, showCell, onItemClick, onDayClick }: MonthCalendarProps) {
  const { gridStart, gridEnd, first, lastIso } = monthWindow(month);
  const [selected, setSelected] = useState<string | null>(null);
  const today = todayIso();
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const it of items) {
      for (let d = it.startDate < gridStart ? gridStart : it.startDate; d <= it.endDate && d <= gridEnd; d = addDaysIso(d, 1)) {
        const list = map.get(d) ?? [];
        list.push(it);
        map.set(d, list);
      }
    }
    return map;
  }, [items, gridStart, gridEnd]);
  const days: string[] = [];
  for (let d = gridStart; d <= gridEnd; d = addDaysIso(d, 1)) days.push(d);
  const [y, m] = month.split("-").map(Number);
  const monthItems = [...byDay.entries()].filter(([d]) => d >= first && d <= lastIso).sort(([a], [b]) => a.localeCompare(b));
  const dayItems = selected ? (byDay.get(selected) ?? []) : [];

  const chip = (it: CalendarItem, compact: boolean) => (
    <button
      key={`${it.kind}-${it.id}`}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onItemClick?.(it);
      }}
      className={cn("flex w-full items-center gap-1.5 rounded px-1.5 text-left", compact ? "py-0.5 text-[11px] leading-tight" : "py-1.5 text-sm hover:bg-muted")}
      title={`${KIND_LABEL[it.kind]} · ${it.title}${showCell && it.cellName ? ` · ${it.cellName}` : ""}`}
    >
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: itemColor(it) }} aria-hidden="true" />
      <span className={cn("truncate", it.canceled && "line-through")}>{it.title}</span>
      {it.kind === "MEETING" && it.meetingId && <span className="text-emerald-600" aria-label="Lançada">✓</span>}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {MONTHS[m - 1].charAt(0).toUpperCase() + MONTHS[m - 1].slice(1)} de {y}
        </h3>
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} label="Mês anterior" variant="outline" size="icon" onClick={() => onMonthChange(shiftMonth(month, -1))} />
          <Button variant="outline" size="sm" onClick={() => onMonthChange(today.slice(0, 7))}>
            Hoje
          </Button>
          <IconButton icon={ChevronRight} label="Próximo mês" variant="outline" size="icon" onClick={() => onMonthChange(shiftMonth(month, 1))} />
        </div>
      </div>

      {/* Computador: grade */}
      <div className={cn("hidden overflow-hidden rounded-lg border sm:block", loading && "opacity-60")}>
        <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs uppercase tracking-wide text-muted-foreground">
          {WEEK.map((w) => (
            <div key={w} className="py-1.5">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const inMonth = d >= first && d <= lastIso;
            return (
              <div
                key={d}
                role="button"
                tabIndex={0}
                onClick={() => (setSelected(d), onDayClick?.(d))}
                onKeyDown={(e) => e.key === "Enter" && (setSelected(d), onDayClick?.(d))}
                className={cn(
                  "min-h-24 cursor-pointer space-y-0.5 border-b border-r p-1 text-xs hover:bg-muted/40",
                  !inMonth && "bg-muted/20 text-muted-foreground",
                  selected === d && "ring-2 ring-inset ring-primary",
                )}
              >
                <div className={cn("mb-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1", d === today && "bg-amber-300 font-semibold text-amber-950")}>
                  {Number(d.slice(8, 10))}
                </div>
                {list.slice(0, 3).map((it) => chip(it, true))}
                {list.length > 3 && <div className="px-1 text-[11px] text-muted-foreground">+{list.length - 3}</div>}
              </div>
            );
          })}
        </div>
      </div>

      {selected && (
        <div className="hidden rounded-lg border p-3 sm:block">
          <p className="mb-1 text-sm font-medium">{formatDate(selected, "long")}</p>
          {dayItems.length === 0 ? <p className="text-sm text-muted-foreground">Nada neste dia.</p> : dayItems.map((it) => <div key={`${it.kind}-${it.id}`}>{chip(it, false)}</div>)}
        </div>
      )}

      {/* Celular: lista por dia */}
      <div className={cn("sm:hidden", loading && "opacity-60")}>
        {monthItems.length === 0 ? (
          <EmptyState title="Nada neste mês" icon={CalendarDays} compact />
        ) : (
          <ul className="divide-y rounded-lg border">
            {monthItems.map(([d, list]) => (
              <li key={d} className="flex gap-3 p-2">
                <div className={cn("w-12 shrink-0 text-center text-xs", d === today && "font-semibold text-amber-700")}>
                  <div className="text-lg leading-none">{Number(d.slice(8, 10))}</div>
                  <div className="uppercase text-muted-foreground">{WEEK[new Date(`${d}T12:00:00`).getDay()]}</div>
                </div>
                <div className="min-w-0 flex-1">
                  {list.map((it) => (
                    <div key={`${it.kind}-${it.id}`}>
                      {chip(it, false)}
                      <p className="pl-5 text-xs text-muted-foreground">
                        {timeLabel(it)}
                        {showCell && it.cellName ? ` · ${it.cellName}` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legenda">
        {PLANNING_TYPES.map((t) => (
          <li key={t.value} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} aria-hidden="true" /> {t.label}
          </li>
        ))}
        {Object.entries(KIND_COLOR).map(([k, c]) => (
          <li key={k} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c }} aria-hidden="true" /> {KIND_LABEL[k]}
          </li>
        ))}
      </ul>
    </div>
  );
}
