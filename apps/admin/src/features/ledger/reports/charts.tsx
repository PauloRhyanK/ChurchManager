import { ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { formatCents } from "@/lib/format";
import { CHART_SERIES } from "@/components/kit";

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

/** Eixo de valores em reais abreviados ("1,2 mil"). */
export const axisMoney = (cents: number) => compact.format(cents / 100);

/** Dica do gráfico com o valor em reais. */
export function MoneyTooltip({ labels }: { labels?: Record<string, string> }) {
  return (
    <ChartTooltip
      cursor={{ fill: "hsl(var(--muted) / 0.5)" }}
      content={
        <ChartTooltipContent
          formatter={(value, name) => (
            <div className="flex w-full items-center justify-between gap-4">
              <span className="text-muted-foreground">{labels?.[String(name)] ?? String(name)}</span>
              <span className="font-mono font-medium tabular-nums">{formatCents(Number(value))}</span>
            </div>
          )}
        />
      }
    />
  );
}

export const seriesColor = (i: number) => CHART_SERIES[i % CHART_SERIES.length];

/** Variação de orçado × realizado em texto curto. */
export function percentOf(part: number, total: number) {
  if (total <= 0) return "—";
  return `${Math.round((part / total) * 100)}%`;
}
