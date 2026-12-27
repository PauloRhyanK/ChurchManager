import { CheckCheck, Flame, Inbox, Timer } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { CHART_AXIS, CHART_GRID, CHART_SERIES, ChartCard, StatGrid } from "@/components/kit";
import { ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { monthLabel } from "@/features/ledger/reports/api";
import { EVEN_CARDS } from "../stat-cards";
import { useInsights } from "./api";
import { daysText, delta, rateText } from "./format";
import { InsightsTable, Section, col } from "./parts";
import type { InsightsParams, RequestsInsights } from "./types";

type MonthRow = { month: string; received: number; delivered: number | null };

export function RequestsSection({ params }: { params: InsightsParams }) {
  const query = useInsights("requests", params);
  // A mesma consulta do bloco Demandas: se ela falhar, o gráfico fica só com os recebidos.
  const tasks = useInsights("tasks", params).data;
  return (
    <Section title="Pedidos" query={query}>
      {(d) => {
        const months: MonthRow[] = d.monthly.map(({ month, received }) => ({
          month,
          received,
          delivered: tasks ? (tasks.monthly.find((m) => m.month === month)?.delivered ?? 0) : null,
        }));
        return (
          <>
            <StatGrid
              className={EVEN_CARDS}
              items={[
                {
                  title: "Recebidos",
                  value: String(d.received.value),
                  icon: Inbox,
                  hint: `${d.received.publicForm} pelo formulário, ${d.received.panel} pelo painel.`,
                  // Mais pedidos não é bom nem ruim: a variação aparece sem cor.
                  ...delta(d.received.value, d.received.previous, "up"),
                  changeType: "neutral",
                },
                {
                  title: "Aceitos",
                  value: String(d.byStatus.accepted),
                  icon: CheckCheck,
                  hint: `${d.byStatus.rejected} recusados, ${d.byStatus.canceled} cancelados e ${d.byStatus.inbox} ainda na entrada.`,
                },
                {
                  title: "Urgentes",
                  value: String(d.urgent.count),
                  icon: Flame,
                  change: d.urgent.rate === null ? undefined : `${rateText(d.urgent.rate)} dos pedidos`,
                },
                {
                  title: "Tempo até a triagem",
                  value: daysText(d.triageTime.avgDays),
                  icon: Timer,
                  hint: `Média de ${d.triageTime.n} pedidos triados. Mediana: ${daysText(d.triageTime.medianDays)}.`,
                  ...delta(d.triageTime.avgDays, d.triageTime.previousAvgDays, "down"),
                },
              ]}
            />
            <InsightsTable<MonthRow>
              title="Recebidos e entregues por mês"
              file="por-mes"
              params={params}
              columns={[
                col.name("Mês", (r) => monthLabel(r.month)),
                col.count("received", "Pedidos recebidos", (r) => r.received),
                { id: "delivered", header: "Demandas entregues", value: (r) => r.delivered, print: (r) => (r.delivered === null ? "—" : String(r.delivered)), align: "right" },
              ]}
              rows={months}
              rowKey={(r) => r.month}
              chart={<MonthlyChart rows={months} withDelivered={Boolean(tasks)} />}
            />
            <div className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-2">
              <InsightsTable<RequestsInsights["byMinistry"][number]>
                title="Por ministério"
                file="pedidos-por-ministerio"
                params={params}
                columns={[
                  col.name("Ministério", (r) => r.name),
                  col.count("received", "Recebidos", (r) => r.received),
                  col.count("accepted", "Aceitos", (r) => r.accepted),
                  col.count("urgent", "Urgentes", (r) => r.urgent),
                  col.count("pieces", "Peças", (r) => r.pieces),
                ]}
                rows={d.byMinistry}
                rowKey={(r) => r.ministryId ?? r.name}
              />
              <InsightsTable<RequestsInsights["byPieceType"][number]>
                title="Peças pedidas por tipo"
                file="pedidos-por-tipo"
                params={params}
                columns={[col.name("Tipo de peça", (r) => r.name), col.count("pieces", "Peças", (r) => r.pieces)]}
                rows={d.byPieceType}
                rowKey={(r) => r.pieceTypeId}
              />
            </div>
          </>
        );
      }}
    </Section>
  );
}

function MonthlyChart({ rows, withDelivered }: { rows: MonthRow[]; withDelivered: boolean }) {
  return (
    <ChartCard
      title="Por mês"
      config={{
        received: { label: "Pedidos recebidos", color: CHART_SERIES[0] },
        ...(withDelivered ? { delivered: { label: "Demandas entregues", color: CHART_SERIES[1] } } : {}),
      }}
      empty={rows.every((r) => !r.received && !r.delivered)}
    >
      <BarChart data={rows.map((r) => ({ ...r, label: monthLabel(r.month) }))} barGap={2} accessibilityLayer>
        <CartesianGrid vertical={false} stroke={CHART_GRID} />
        <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} fontSize={12} />
        <ChartTooltip cursor={{ fill: "hsl(var(--muted) / 0.5)" }} content={<ChartTooltipContent />} />
        <ChartLegend itemSorter={null} content={<ChartLegendContent />} />
        <Bar dataKey="received" fill={CHART_SERIES[0]} radius={[4, 4, 0, 0]} barSize={28} />
        {withDelivered && <Bar dataKey="delivered" fill={CHART_SERIES[1]} radius={[4, 4, 0, 0]} barSize={28} />}
      </BarChart>
    </ChartCard>
  );
}
