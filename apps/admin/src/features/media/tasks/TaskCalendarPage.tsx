import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { addMonths, isSameMonth, parse } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { EmptyState, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate, toDateInputValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { taskKeys, tasksApi } from "./api";
import { monthGrid, placeOnDays, type DayTasks } from "./calendar-grid";
import { useOpenTask } from "./paths";
import { TasksShell } from "./TasksToolbar";
import type { TaskCalendarItem } from "./types";

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const TONE = {
  due: "bg-amber-100 text-amber-900 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-200",
  publish: "bg-sky-100 text-sky-900 hover:bg-sky-200 dark:bg-sky-500/20 dark:text-sky-200",
};
const KIND = { due: "Prazo", publish: "Publicação" };
const monthKey = (date: Date) => toDateInputValue(date).slice(0, 7);

/** O mês da URL (`?mes=2026-12`) ou o atual. */
function monthOf(param: string | null): Date {
  return param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) ? parse(param, "yyyy-MM", new Date()) : new Date();
}

/** `/midia/demandas/calendario`: o mês em grade; no celular, só os dias que têm demanda. */
export default function TaskCalendarPage() {
  const [params, setParams] = useSearchParams();
  const openTask = useOpenTask();
  const key = monthKey(monthOf(params.get("mes")));
  const month = useMemo(() => monthOf(key), [key]);
  const days = useMemo(() => monthGrid(month), [month]);
  const [from, to] = [toDateInputValue(days[0]), toDateInputValue(days[days.length - 1])];
  const query = useQuery({
    queryKey: [...taskKeys.calendar, from, to],
    queryFn: () => tasksApi.calendar(from, to),
    placeholderData: keepPreviousData,
  });
  const byDay = useMemo(() => placeOnDays(query.data ?? []), [query.data]);
  const today = toDateInputValue(new Date());

  function show(next: Date) {
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        if (monthKey(next) === monthKey(new Date())) out.delete("mes");
        else out.set("mes", monthKey(next));
        return out;
      },
      { replace: true },
    );
  }

  const busyDays = days.filter((d) => isSameMonth(d, month) && byDay.has(toDateInputValue(d)));
  return (
    <TasksShell view="calendar">
      <div className="flex flex-wrap items-center gap-2">
        <IconButton icon={ChevronLeft} label="Mês anterior" variant="outline" onClick={() => show(addMonths(month, -1))} />
        <h2 className="min-w-40 text-center font-semibold first-letter:uppercase" aria-live="polite">
          {formatDate(month, "month")}
        </h2>
        <IconButton icon={ChevronRight} label="Próximo mês" variant="outline" onClick={() => show(addMonths(month, 1))} />
        <Button type="button" variant="ghost" size="sm" onClick={() => show(new Date())}>
          Hoje
        </Button>
        <div className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
          {(["due", "publish"] as const).map((kind) => (
            <span key={kind} className="flex items-center gap-1.5">
              <span className={cn("h-3 w-3 rounded", TONE[kind])} aria-hidden="true" />
              {KIND[kind]}
            </span>
          ))}
        </div>
      </div>

      {query.isError && !query.data ? (
        <EmptyState
          title="Não foi possível carregar o calendário"
          description={getApiErrorMessage(query.error)}
          action={
            <Button size="sm" onClick={() => void query.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      ) : (
        <div aria-busy={query.isFetching} className={cn("transition-opacity", query.isPlaceholderData && "opacity-60")}>
          <div className="hidden overflow-hidden rounded-xl border bg-border sm:grid sm:grid-cols-7 sm:gap-px">
            {WEEKDAYS.map((name) => (
              <div key={name} className="bg-muted py-1.5 text-center text-xs font-medium text-muted-foreground">
                {name}
              </div>
            ))}
            {days.map((date) => {
              const day = toDateInputValue(date);
              return (
                <div key={day} className={cn("min-h-28 min-w-0 space-y-1 bg-card p-1.5", !isSameMonth(date, month) && "bg-muted/40")}>
                  <span
                    className={cn(
                      "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums text-muted-foreground",
                      day === today && "bg-primary font-semibold text-primary-foreground",
                    )}
                    aria-label={formatDate(day, "long")}
                  >
                    {date.getDate()}
                  </span>
                  <DayItems tasks={byDay.get(day)} onOpen={openTask} />
                </div>
              );
            })}
          </div>

          <ul className="space-y-3 sm:hidden">
            {busyDays.map((date) => {
              const day = toDateInputValue(date);
              return (
                <li key={day} className="space-y-1.5 rounded-xl border bg-card p-3">
                  <h3 className={cn("text-sm font-medium", day === today && "text-primary")}>
                    {WEEKDAYS[date.getDay()]}, {formatDate(day, "dayMonth")}
                  </h3>
                  <DayItems tasks={byDay.get(day)} onOpen={openTask} />
                </li>
              );
            })}
            {!query.isPending && busyDays.length === 0 && (
              <li>
                <EmptyState title="Nenhuma demanda neste mês" />
              </li>
            )}
          </ul>
        </div>
      )}
    </TasksShell>
  );
}

function DayItems({ tasks, onOpen }: { tasks: DayTasks | undefined; onOpen: (id: string) => void }) {
  if (!tasks) return null;
  const chip = (kind: keyof DayTasks) => (item: TaskCalendarItem) => (
    <button
      key={`${kind}-${item.id}`}
      type="button"
      title={`${KIND[kind]} · #${item.number} ${item.title}`}
      onClick={() => onOpen(item.id)}
      className={cn("block w-full truncate rounded px-1.5 py-1 text-left text-xs", TONE[kind])}
    >
      <span className="sr-only">{KIND[kind]}: </span>
      {item.title}
    </button>
  );
  return (
    <>
      {tasks.due.map(chip("due"))}
      {tasks.publish.map(chip("publish"))}
    </>
  );
}
