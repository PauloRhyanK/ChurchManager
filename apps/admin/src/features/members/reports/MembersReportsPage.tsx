import { useQuery } from "@tanstack/react-query";
import { BarChart3, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, XAxis, YAxis } from "recharts";
import { ChartCard, DataTable, EntityTabs, ExportMenu, PageShell, StatGrid, type DataTableColumn } from "@/components/kit";
import { CHART_AXIS, CHART_GRID, CHART_SERIES } from "@/components/kit";
import { ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { exportTable, type ExportColumn } from "@/lib/export";
import { toDateInputValue } from "@/lib/format";
import { useMemberOptions } from "../shared/use-member-options";
import { reportsApi } from "./reports-api";

type Row = Record<string, string | number>;
const monthLabel = (m: string) => `${m.slice(5)}/${m.slice(2, 4)}`;

/** Tabela + gráfico de barras + exportação de uma seção do relatório. */
function Section({
  title, rows, labelHeader, series, fileName, loading,
}: {
  title: string;
  rows: Row[];
  labelHeader: string;
  series: { key: string; label: string }[];
  fileName: string;
  loading: boolean;
}) {
  const columns: DataTableColumn<Row>[] = [
    { id: "label", header: labelHeader, cell: (r) => String(r.label) },
    ...series.map<DataTableColumn<Row>>((s) => ({ id: s.key, header: s.label, align: "right", cell: (r) => String(r[s.key] ?? 0) })),
  ];
  const exportCols: ExportColumn<Row>[] = [
    { header: labelHeader, value: (r) => String(r.label), width: 28 },
    ...series.map((s) => ({ header: s.label, value: (r: Row) => Number(r[s.key] ?? 0), width: 14 })),
  ];
  const config = Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: CHART_SERIES[i % CHART_SERIES.length] }]));
  return (
    <div className="space-y-4">
      <ChartCard
        title={title}
        loading={loading}
        empty={!rows.length}
        config={config}
        actions={<ExportMenu onExport={(f) => exportTable(f, fileName, exportCols, rows)} disabled={!rows.length} />}
      >
        <BarChart data={rows} margin={{ left: -16 }}>
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} interval={0} angle={rows.length > 8 ? -30 : 0} textAnchor={rows.length > 8 ? "end" : "middle"} height={rows.length > 8 ? 60 : 30} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
          <ChartTooltip content={<ChartTooltipContent />} />
          {series.length > 1 && <Legend />}
          {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={`var(--color-${s.key})`} radius={[3, 3, 0, 0]} />)}
        </BarChart>
      </ChartCard>
      <DataTable columns={columns} data={rows} rowKey={(r) => String(r.label)} isLoading={loading} />
    </div>
  );
}

/** `/pessoas/relatorios`: situação, filial, idade e sexo, novos membros, batismos, visitantes e ministérios. */
export default function MembersReportsPage() {
  const today = new Date();
  const [from, setFrom] = useState(toDateInputValue(new Date(today.getFullYear() - 1, today.getMonth(), today.getDate() + 1)));
  const [to, setTo] = useState(toDateInputValue(today));
  const [branchId, setBranchId] = useState("");
  const options = useMemberOptions();
  const q = useQuery({
    queryKey: ["members", "reports", from, to, branchId],
    queryFn: () => reportsApi.summary({ from, to, branchId: branchId || undefined }),
  });
  const d = q.data;
  const loading = q.isLoading;
  const months = useMemo(() => d?.newMembers.map((m, i) => ({ label: monthLabel(m.month), novos: m.total, batismos: d.baptisms.months[i]?.total ?? 0 })) ?? [], [d]);

  return (
    <PageShell title="Relatórios" description="Números do cadastro, com gráfico e exportação." icon={BarChart3} back={{ to: "/pessoas", label: "Pessoas" }}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted-foreground">De<Input type="date" className="mt-1 w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs text-muted-foreground">Até<Input type="date" className="mt-1 w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="text-xs text-muted-foreground">
          Filial
          <select className="mt-1 block h-10 rounded-md border bg-background px-2 text-sm" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">Todas</option>
            {options.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      </div>
      <StatGrid
        loading={loading}
        items={[
          { title: "Pessoas cadastradas", value: String(d?.totals.people ?? 0), icon: Users },
          { title: "Ativas (sem desligados e falecidos)", value: String(d?.totals.active ?? 0), icon: Users },
          { title: "Batismos no período", value: String(d?.baptisms.total ?? 0), icon: BarChart3 },
          { title: "Visitantes que viraram membros", value: `${d?.visitors.rate ?? 0}%`, icon: BarChart3, change: `${d?.visitors.converted ?? 0} de ${d?.visitors.total ?? 0}` },
        ]}
      />
      <EntityTabs
        tabs={[
          { value: "situacao", label: "Situação", icon: Users, content: <Section title="Pessoas por situação" loading={loading} labelHeader="Situação" series={[{ key: "total", label: "Pessoas" }]} fileName="pessoas-por-situacao" rows={(d?.byStatus ?? []).map((r) => ({ label: r.label, total: r.total }))} /> },
          { value: "filial", label: "Filial", icon: Users, content: <Section title="Pessoas por filial" loading={loading} labelHeader="Filial" series={[{ key: "total", label: "Pessoas" }, { key: "members", label: "Membros" }]} fileName="pessoas-por-filial" rows={(d?.byBranch ?? []).map((r) => ({ label: r.label, total: r.total, members: r.members }))} /> },
          { value: "idade", label: "Idade e sexo", icon: Users, content: <Section title="Faixa etária e sexo" loading={loading} labelHeader="Faixa" series={[{ key: "male", label: "Homens" }, { key: "female", label: "Mulheres" }, { key: "unknown", label: "Não informado" }]} fileName="faixa-etaria-e-sexo" rows={(d?.ageSex ?? []).map((r) => ({ label: r.label, male: r.male, female: r.female, unknown: r.unknown }))} /> },
          { value: "novos", label: "Novos e batismos", icon: Users, content: <Section title="Novos membros e batismos por mês" loading={loading} labelHeader="Mês" series={[{ key: "novos", label: "Novos membros" }, { key: "batismos", label: "Batismos" }]} fileName="novos-membros-e-batismos" rows={months} /> },
          { value: "visitantes", label: "Visitantes", icon: Users, content: <Section title="Visitantes e conversão" loading={loading} labelHeader="Mês" series={[{ key: "visitors", label: "Visitantes" }, { key: "converted", label: "Viraram membros ou congregados" }]} fileName="visitantes-e-conversao" rows={(d?.visitors.months ?? []).map((m) => ({ label: monthLabel(m.month), visitors: m.visitors, converted: m.converted }))} /> },
          { value: "ministerios", label: "Ministérios", icon: Users, content: <Section title="Pessoas por ministério" loading={loading} labelHeader="Ministério" series={[{ key: "total", label: "Pessoas" }, { key: "leaders", label: "Líderes" }]} fileName="pessoas-por-ministerio" rows={(d?.ministries ?? []).map((m) => ({ label: m.label, total: m.total, leaders: m.leaders }))} /> },
        ]}
      />
    </PageShell>
  );
}
