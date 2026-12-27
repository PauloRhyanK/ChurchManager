import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarCheck, HandHeart, Network, Sprout, TrendingUp, Users, UsersRound } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { CHART_AXIS, CHART_GRID, CHART_SERIES, ChartCard, PeriodFilter, ReportPage, type ReportColumn, type StatItem } from "@/components/kit";
import { ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { SelectField } from "@/features/members/shared/SelectField";
import { formatDate, type DateRange } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { addDaysIso, todayIso } from "../shared/helpers";
import { cellKeys, type SupervisionData } from "../shared/types";

type Row = SupervisionData["cells"][number];

/** `/celulas/supervisao`: indicadores por rede/supervisão. */
export default function SupervisionPage() {
  const [range, setRange] = useState<DateRange>({ from: addDaysIso(todayIso(), -89), to: todayIso() });
  const [nodeId, setNodeId] = useState("");
  const options = useQuery({ queryKey: cellKeys.options, queryFn: cellsApi.options, staleTime: 60_000 });
  const q = useQuery({
    queryKey: [...cellKeys.supervision, range.from, range.to, nodeId],
    queryFn: () => cellsApi.supervision({ from: range.from || undefined, to: range.to || undefined, nodeId: nodeId || undefined }),
  });
  const d = q.data;
  const t = d?.totals;

  const summary: StatItem[] = t
    ? [
        { title: "Células ativas", value: String(t.activeCells), icon: Network, hint: `${t.participants} participantes` },
        { title: "Média de presença", value: String(t.averageAttendance).replace(".", ","), icon: UsersRound, hint: `${t.meetingsHeld} reuniões no período` },
        { title: "Visitantes", value: String(t.visitors), icon: Users },
        { title: "Decisões por Cristo", value: String(t.decisions), icon: HandHeart },
        { title: "Relatórios atrasados", value: String(t.overdueReports), icon: AlertTriangle, iconColor: t.overdueReports ? "text-amber-600" : undefined },
        { title: "Multiplicações", value: String(t.multiplications), icon: Sprout },
        {
          title: "Crescimento",
          value: t.growthPercent === null ? "—" : `${t.growthPercent > 0 ? "+" : ""}${String(t.growthPercent).replace(".", ",")}%`,
          icon: TrendingUp,
          hint: `${t.participantsAtStart} → ${t.participantsAtEnd} participantes`,
          changeType: t.growthPercent === null ? "neutral" : t.growthPercent >= 0 ? "positive" : "negative",
        },
      ]
    : [];

  const columns: ReportColumn<Row>[] = [
    { id: "name", header: "Célula", value: (r) => r.name, cell: (r) => <Link className="font-medium underline-offset-4 hover:underline" to={`/celulas/${r.id}`}>{r.name}</Link>, width: 28 },
    { id: "node", header: "Supervisão", value: (r) => r.nodePath.join(" › "), width: 24 },
    { id: "leader", header: "Líder", value: (r) => r.leader ?? "", width: 22 },
    { id: "participants", header: "Participantes", value: (r) => r.participants, align: "right", width: 14 },
    { id: "meetings", header: "Reuniões", value: (r) => r.meetings, align: "right", width: 11 },
    { id: "avg", header: "Média de presença", value: (r) => r.averageAttendance, align: "right", width: 16, format: "#,##0.0", cell: (r) => String(r.averageAttendance).replace(".", ",") },
    { id: "visitors", header: "Visitantes", value: (r) => r.visitors, align: "right", width: 11 },
    { id: "decisions", header: "Decisões", value: (r) => r.decisions, align: "right", width: 11 },
    {
      id: "overdue",
      header: "Relatório",
      value: (r) => (r.overdue ? "Atrasado" : "Em dia"),
      cell: (r) => (r.overdue ? <span className="font-medium text-amber-700">Atrasado</span> : <span className="text-emerald-700">Em dia</span>),
      width: 12,
    },
    { id: "last", header: "Última reunião", value: (r) => (r.lastMeetingDate ? formatDate(r.lastMeetingDate) : ""), width: 15 },
  ];

  const series = (d?.series ?? []).map((s) => ({ ...s, label: formatDate(s.weekStart, "dayMonth") }));
  const groups = d?.groups ?? [];
  const nodes = (options.data?.nodes ?? []).filter((n) => n.active).map((n) => ({ value: n.id, label: `${n.name} (${n.typeName})` }));

  const tooltip = <ChartTooltip content={<ChartTooltipContent />} />;
  const chart = (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title="Presença por semana"
        description="Média de presentes por reunião e visitantes, semana a semana."
        config={{ averageAttendance: { label: "Média de presença", color: CHART_SERIES[0] }, visitors: { label: "Visitantes", color: CHART_SERIES[2] } }}
        loading={q.isLoading}
        empty={series.length === 0}
      >
        <LineChart data={series} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
          <YAxis tickLine={false} axisLine={false} width={32} fontSize={12} allowDecimals={false} />
          {tooltip}
          <Line type="monotone" dataKey="averageAttendance" stroke={CHART_SERIES[0]} strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="visitors" stroke={CHART_SERIES[2]} strokeWidth={2} dot={false} />
        </LineChart>
      </ChartCard>
      <ChartCard
        title={nodeId ? "Por supervisão" : "Por rede"}
        description="Média de presença, visitantes e decisões."
        config={{ averageAttendance: { label: "Média de presença", color: CHART_SERIES[0] }, visitors: { label: "Visitantes", color: CHART_SERIES[2] }, decisions: { label: "Decisões", color: CHART_SERIES[1] } }}
        loading={q.isLoading}
        empty={groups.length === 0}
      >
        <BarChart data={groups} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} interval={0} tickFormatter={(v: string) => (v.length > 12 ? `${v.slice(0, 11)}…` : v)} />
          <YAxis tickLine={false} axisLine={false} width={32} fontSize={12} allowDecimals={false} />
          {tooltip}
          <Bar dataKey="averageAttendance" fill={CHART_SERIES[0]} radius={[3, 3, 0, 0]} />
          <Bar dataKey="visitors" fill={CHART_SERIES[2]} radius={[3, 3, 0, 0]} />
          <Bar dataKey="decisions" fill={CHART_SERIES[1]} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ChartCard>
    </div>
  );

  return (
    <ReportPage<Row>
      title="Supervisão"
      description="Como estão as células de cada rede e supervisão no período."
      icon={CalendarCheck}
      filters={
        <div className="flex flex-wrap items-center gap-3">
          <PeriodFilter value={range} onChange={setRange} />
          {nodes.length > 0 && (
            <div className="w-full sm:w-64">
              <SelectField value={nodeId} onChange={setNodeId} options={nodes} emptyLabel="Todas as redes e supervisões" placeholder="Rede ou supervisão" />
            </div>
          )}
        </div>
      }
      summary={summary}
      chart={chart}
      columns={columns}
      rows={d?.cells}
      rowKey={(r) => r.id}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => void q.refetch()}
      emptyText="Nenhuma célula neste recorte."
      fileName={`supervisao-celulas-${range.from}-a-${range.to}`}
      printSubtitle={`${formatDate(range.from)} a ${formatDate(range.to)}`}
    />
  );
}
