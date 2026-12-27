import { useCallback, useId, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { DateField } from "@/components/kit";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { presetRange, todayInBrasilia, type Preset } from "./format";
import type { InsightsParams } from "./types";

const PRESETS: { value: Preset; label: string }[] = [
  { value: "30d", label: "30 dias" },
  { value: "90d", label: "90 dias" },
  { value: "year", label: "Este ano" },
];

/** Período e comparação na URL: o link leva aos mesmos números. Sem nada na URL, os últimos 90 dias. */
export function useInsightsPeriod() {
  const [params, setParams] = useSearchParams();
  const today = todayInBrasilia();
  const from = params.get("from");
  const to = params.get("to");
  const compare = params.get("compare") === "true";
  const state = useMemo((): InsightsParams => {
    const standard = presetRange("90d", today);
    return { from: from || standard.from, to: to || standard.to, compare };
  }, [from, to, compare, today]);

  const set = useCallback(
    (patch: Record<string, string>) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [name, value] of Object.entries(patch)) {
            if (value) next.set(name, value);
            else next.delete(name);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { state, set, today };
}

export function PeriodBar({ state, set, today }: ReturnType<typeof useInsightsPeriod>) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Período">
        {PRESETS.map(({ value, label }) => {
          const range = presetRange(value, today);
          const active = range.from === state.from && range.to === state.to;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              onClick={() => set(range)}
              className={cn("rounded-full border px-4 py-1.5 text-sm transition-colors", active ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted")}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <DateField aria-label="De" value={state.from} max={state.to} onChange={(day) => set({ from: day, to: state.to })} />
        <span className="text-sm text-muted-foreground">a</span>
        <DateField aria-label="Até" value={state.to} min={state.from} max={today} onChange={(day) => set({ from: state.from, to: day })} />
      </div>
      <div className="flex items-center gap-2">
        <Switch id={id} checked={state.compare} onCheckedChange={(on) => set({ compare: on ? "true" : "" })} />
        <Label htmlFor={id} className="font-normal">
          Comparar com o período anterior
        </Label>
      </div>
    </div>
  );
}
