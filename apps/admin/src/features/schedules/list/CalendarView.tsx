import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "@/components/kit";
import { cn } from "@/lib/utils";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY, WEEKDAYS_SHORT } from "../shared/labels";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** Calendário mensal: cada dia com evento mostra pontos; clicar escolhe o dia. */
export function CalendarView({
  month,
  onMonthChange,
  selected,
  onSelect,
  ministryId,
}: {
  /** "YYYY-MM" */
  month: string;
  onMonthChange: (m: string) => void;
  selected: string;
  onSelect: (day: string) => void;
  ministryId?: string;
}) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const lead = first.getDay();
  const dots = useQuery({
    queryKey: [...SCHEDULES_KEY, "calendar", month, ministryId ?? ""],
    queryFn: () => schedulesApi.calendar({ from: ymd(y, m - 1, 1), to: ymd(y, m - 1, days), ministryId }),
  });
  const count = new Map((dots.data ?? []).map((d) => [d.date, d.count]));
  const shift = (delta: number) => {
    const d = new Date(y, m - 1 + delta, 1);
    onMonthChange(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  };
  const today = new Date();
  const todayStr = ymd(today.getFullYear(), today.getMonth(), today.getDate());
  const title = first.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="mb-2 flex items-center justify-between">
        <IconButton icon={ChevronLeft} label="Mês anterior" onClick={() => shift(-1)} />
        <p className="text-sm font-medium capitalize">{title}</p>
        <IconButton icon={ChevronRight} label="Próximo mês" onClick={() => shift(1)} />
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {WEEKDAYS_SHORT.map((d) => (
          <div key={d} className="py-1 font-medium text-muted-foreground">
            {d}
          </div>
        ))}
        {Array.from({ length: lead }).map((_, i) => (
          <div key={`e${i}`} />
        ))}
        {Array.from({ length: days }).map((_, i) => {
          const day = ymd(y, m - 1, i + 1);
          const n = count.get(day) ?? 0;
          return (
            <button
              key={day}
              type="button"
              onClick={() => onSelect(day)}
              aria-label={`${i + 1}${n ? `, ${n} evento(s)` : ""}`}
              aria-pressed={selected === day}
              className={cn(
                "flex h-11 flex-col items-center justify-center gap-0.5 rounded-md border border-transparent text-sm transition-colors hover:bg-muted",
                day === todayStr && "border-primary/40",
                selected === day && "bg-primary text-primary-foreground hover:bg-primary",
              )}
            >
              {i + 1}
              <span className="flex h-1.5 gap-0.5">
                {Array.from({ length: Math.min(n, 3) }).map((_, k) => (
                  <span key={k} className={cn("h-1.5 w-1.5 rounded-full", selected === day ? "bg-primary-foreground" : "bg-primary")} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
