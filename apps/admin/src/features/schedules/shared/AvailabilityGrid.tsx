import { cn } from "@/lib/utils";
import { PERIOD_LABELS, WEEKDAYS_SHORT } from "./labels";
import type { AvailabilityCell, ScalePeriod } from "./types";

const PERIODS: ScalePeriod[] = ["MORNING", "AFTERNOON", "EVENING"];

/** Quadro semanal (dia × período). Sem nenhum marcado = disponível sempre. */
export function AvailabilityGrid({
  value,
  onChange,
  disabled,
}: {
  value: AvailabilityCell[];
  onChange: (next: AvailabilityCell[]) => void;
  disabled?: boolean;
}) {
  const has = (weekday: number, period: ScalePeriod) => value.some((v) => v.weekday === weekday && v.period === period);
  const toggle = (weekday: number, period: ScalePeriod) =>
    onChange(has(weekday, period) ? value.filter((v) => !(v.weekday === weekday && v.period === period)) : [...value, { weekday, period }]);
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[20rem] border-separate border-spacing-1 text-center text-xs">
          <thead>
            <tr>
              <th />
              {WEEKDAYS_SHORT.map((d) => (
                <th key={d} className="font-medium text-muted-foreground">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERIODS.map((p) => (
              <tr key={p}>
                <th className="pr-1 text-left font-medium text-muted-foreground">{PERIOD_LABELS[p]}</th>
                {WEEKDAYS_SHORT.map((_, wd) => (
                  <td key={wd}>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={has(wd, p)}
                      aria-label={`${WEEKDAYS_SHORT[wd]}, ${PERIOD_LABELS[p]}`}
                      onClick={() => toggle(wd, p)}
                      className={cn(
                        "h-8 w-full min-w-8 rounded-md border text-xs transition-colors",
                        has(wd, p) ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
                      )}
                    >
                      {has(wd, p) ? "✓" : ""}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {value.length === 0 ? "Nada marcado: disponível em qualquer dia e horário." : "Marque os dias e períodos em que pode servir."}
      </p>
    </div>
  );
}
