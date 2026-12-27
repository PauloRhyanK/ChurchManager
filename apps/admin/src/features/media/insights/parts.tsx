import type { UseQueryResult } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { CHART_AXIS, CHART_GRID, CHART_SERIES, ChartCard, EmptyState, ReportPage, type ReportColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { errorText } from "@/features/members/shared/helpers";
import { formatDate } from "@/lib/format";
import { daysText, numberText, rateText } from "./format";
import type { InsightsParams } from "./types";

/** Casca de um bloco: título, carregando, erro com "Tentar de novo" e conteúdo. */
export function Section<T>({ title, query, children }: { title: string; query: UseQueryResult<T, unknown>; children: (data: T) => ReactNode }) {
  return (
    <section className="space-y-4" aria-label={title}>
      <h2 className="text-xl font-bold tracking-tight">{title}</h2>
      {query.data ? (
        children(query.data)
      ) : query.isError ? (
        <EmptyState
          icon={AlertTriangle}
          title="Não foi possível carregar"
          description={errorText(query.error)}
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      ) : (
        <Skeleton className="h-64 rounded-xl" />
      )}
    </section>
  );
}

interface InsightsTableProps<T> {
  title: string;
  /** Parte do nome do arquivo: `midia-<file>-<de>-a-<até>`. */
  file: string;
  params: InsightsParams;
  columns: ReportColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  chart?: ReactNode;
}

/** Tabela com exportação, no tamanho de quem divide a tela com outras. */
export function InsightsTable<T>({ file, params, ...props }: InsightsTableProps<T>) {
  return (
    <div className="min-w-0 [&_h1]:text-base [&_h1]:font-semibold">
      <ReportPage<T>
        {...props}
        bare
        emptyText="Sem dados no período."
        fileName={`midia-${file}-${params.from}-a-${params.to}`}
        printSubtitle={`${formatDate(params.from)} a ${formatDate(params.to)}`}
      />
    </div>
  );
}

type Get<T, V> = (row: T) => V;

/** Colunas: número na planilha, texto com unidade na tela. */
export const col = {
  name: <T,>(header: string, value: Get<T, string>): ReportColumn<T> => ({ id: "name", header, value, width: 32 }),
  count: <T,>(id: string, header: string, value: Get<T, number>): ReportColumn<T> => ({ id, header, value, align: "right" }),
  decimal: <T,>(id: string, header: string, value: Get<T, number | null>): ReportColumn<T> => ({ id, header, value, print: (r) => numberText(value(r)), align: "right" }),
  days: <T,>(id: string, header: string, value: Get<T, number | null>): ReportColumn<T> => ({ id, header, value, print: (r) => daysText(value(r)), align: "right" }),
  rate: <T,>(id: string, header: string, value: Get<T, number | null>): ReportColumn<T> => ({ id, header, value, print: (r) => rateText(value(r)), align: "right", format: "0%" }),
};

const cursor = { fill: "hsl(var(--muted) / 0.5)" };
const labelStyle = { fill: "hsl(var(--foreground))", fontSize: 12 };

interface BarsProps {
  title: string;
  /** Nome da série, na dica do gráfico. */
  series: string;
  data: { label: string; value: number | null }[];
  /** Texto do valor na ponta da barra. */
  text: (value: number | null) => string;
  horizontal?: boolean;
  footer?: ReactNode;
}

/** Uma série só, com o valor escrito em cada barra. */
export function Bars({ title, series, data, text, horizontal, footer }: BarsProps) {
  const rows = data.map((d) => ({ label: d.label, value: d.value ?? 0, text: text(d.value) }));
  const category = { dataKey: "label", tickLine: false, axisLine: { stroke: CHART_AXIS }, fontSize: 12 };
  return (
    <ChartCard title={title} config={{ value: { label: series, color: CHART_SERIES[0] } }} empty={rows.every((r) => r.value === 0)} heightClassName="h-56" footer={footer}>
      <BarChart data={rows} layout={horizontal ? "vertical" : "horizontal"} margin={horizontal ? { right: 64 } : { top: 20 }} accessibilityLayer>
        {/* Deitado, o eixo de valores não aparece: o número já está na ponta da barra. */}
        {!horizontal && <CartesianGrid vertical={false} stroke={CHART_GRID} />}
        {horizontal ? <XAxis type="number" hide /> : <XAxis {...category} />}
        {horizontal ? <YAxis type="category" width={96} {...category} /> : <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} fontSize={12} />}
        <ChartTooltip cursor={cursor} content={<ChartTooltipContent />} />
        <Bar dataKey="value" fill={CHART_SERIES[0]} radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={horizontal ? 24 : 56}>
          <LabelList dataKey="text" position={horizontal ? "right" : "top"} style={labelStyle} />
        </Bar>
      </BarChart>
    </ChartCard>
  );
}
