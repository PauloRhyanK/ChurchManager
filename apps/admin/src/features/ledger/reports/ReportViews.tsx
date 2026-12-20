import { useQuery } from "@tanstack/react-query";
import { Landmark, Layers, Scale, Tags, Truck, Users, Wallet } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartCard, CHART_AXIS, CHART_GRID, CHART_SERIES, ReportPage, type ReportColumn } from "@/components/kit";
import { cn } from "@/lib/utils";
import { formatCents, formatDate } from "@/lib/format";
import { LEDGER_KEY } from "../shared";
import {
  monthLabel,
  reportsApi,
  type ByCategoryData,
  type BySupplierData,
  type CashFlowMonth,
  type CategoryRow,
  type CostCenterRow,
  type DreLine,
  type MemberRow,
  type SupplierRow,
} from "./api";
import { MoneyTooltip, axisMoney } from "./charts";
import { ReportFilters, periodText, useReportFilters, type ReportFilterState } from "./filters";

const INCOME_COLOR = CHART_SERIES[2];
const EXPENSE_COLOR = CHART_SERIES[1];
const BACK = { to: "/financeiro/relatorios", label: "Relatórios" };

/** Coluna de dinheiro: número na planilha, "R$ 1.234,56" na tela e na impressão. */
function moneyCol<T>(id: string, header: string, get: (row: T) => number, extra: Partial<ReportColumn<T>> = {}): ReportColumn<T> {
  return {
    id,
    header,
    value: (r) => get(r) / 100,
    print: (r) => formatCents(get(r)),
    cell: (r) => formatCents(get(r)),
    align: "right",
    format: "#,##0.00",
    width: 16,
    ...extra,
  };
}

function useReportQuery<T>(name: string, fn: (p: Record<string, string>) => Promise<T>, state: ReportFilterState, extra: Record<string, string> = {}) {
  const params = {
    from: state.from,
    to: state.to,
    branchId: state.branchId ?? "",
    accountId: state.accountId ?? "",
    costCenterId: state.costCenterId ?? "",
    basis: state.basis,
    ...extra,
  };
  return useQuery({ queryKey: [...LEDGER_KEY, "reports", name, params], queryFn: () => fn(params) });
}

function useKindParam() {
  const [params, setParams] = useSearchParams();
  const kind: "INCOME" | "EXPENSE" = params.get("kind") === "INCOME" ? "INCOME" : "EXPENSE";
  const setKind = (v: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v === "INCOME") next.set("kind", v);
        else next.delete("kind");
        return next;
      },
      { replace: true },
    );
  return { kind, setKind };
}

const KIND_OPTIONS = [
  { value: "EXPENSE", label: "Despesas" },
  { value: "INCOME", label: "Receitas" },
];

/* ───────── DRE ───────── */

export function DreReport() {
  const { state, set, defaults } = useReportFilters();
  const q = useReportQuery("dre", (p) => reportsApi.dre(p as never), state);
  const data = q.data;
  const columns: ReportColumn<DreLine>[] = [
    {
      id: "name",
      header: "Conta",
      width: 36,
      value: (r) => `${"  ".repeat(r.depth)}${r.name}`,
      print: (r) => `${"\u00a0\u00a0\u00a0".repeat(r.depth)}${r.name}`,
      cell: (r) => (
        <span style={{ paddingLeft: r.depth * 16 }} className={cn("whitespace-nowrap", (r.isGroup || r.kind === "RESULT") && "font-semibold")}>
          {r.name}
        </span>
      ),
    },
    ...(data?.months ?? []).map((m, i) => moneyCol<DreLine>(m, monthLabel(m), (r) => r.monthly[i] ?? 0, { cell: (r) => <span className={cn(r.kind === "RESULT" && (r.monthly[i] ?? 0) < 0 && "text-red-700")}>{formatCents(r.monthly[i] ?? 0)}</span> })),
    moneyCol<DreLine>("total", "Total", (r) => r.totalCents, { cell: (r) => <span className={cn("font-semibold", r.kind === "RESULT" && r.totalCents < 0 && "text-red-700")}>{formatCents(r.totalCents)}</span> }),
  ];
  const income = data?.lines.find((l) => l.key === "total-INCOME");
  const expense = data?.lines.find((l) => l.key === "total-EXPENSE");
  const chartData = (data?.months ?? []).map((m, i) => ({ label: monthLabel(m), incomeCents: income?.monthly[i] ?? 0, expenseCents: expense?.monthly[i] ?? 0 }));
  return (
    <ReportPage<DreLine>
      title="DRE — receitas e despesas"
      description="Demonstrativo por categoria do plano de contas, mês a mês."
      icon={Scale}
      back={BACK}
      filters={<ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, costCenter: true, basis: true }} />}
      columns={columns}
      rows={data?.lines}
      rowKey={(r) => r.key}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => q.refetch()}
      fileName={`dre-${state.from}-a-${state.to}`}
      printSubtitle={periodText(state, state.basis)}
      chart={
        <ChartCard title="Receitas × despesas por mês" config={{ incomeCents: { label: "Receitas", color: INCOME_COLOR }, expenseCents: { label: "Despesas", color: EXPENSE_COLOR } }} loading={q.isLoading} empty={chartData.every((c) => !c.incomeCents && !c.expenseCents)} heightClassName="h-72">
          <BarChart data={chartData}>
            <CartesianGrid vertical={false} stroke={CHART_GRID} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
            <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={48} fontSize={12} />
            <MoneyTooltip />
            <Bar dataKey="incomeCents" fill={INCOME_COLOR} radius={[3, 3, 0, 0]} />
            <Bar dataKey="expenseCents" fill={EXPENSE_COLOR} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ChartCard>
      }
    />
  );
}

/* ───────── Fluxo de caixa ───────── */

export function CashFlowReport() {
  const { state, set, defaults } = useReportFilters();
  const q = useReportQuery("cash-flow", (p) => reportsApi.cashFlow(p as never), { ...state, basis: "cash" });
  const data = q.data;
  const withTransfers = Boolean(state.accountId);
  const net = (r: CashFlowMonth) => r.inCents - r.outCents + r.transferInCents - r.transferOutCents;
  const columns: ReportColumn<CashFlowMonth>[] = [
    { id: "month", header: "Mês", value: (r) => monthLabel(r.month), width: 12 },
    moneyCol("opening", "Saldo inicial", (r) => r.openingCents),
    moneyCol("in", "Entradas", (r) => r.inCents),
    moneyCol("out", "Saídas", (r) => r.outCents),
    ...(withTransfers ? [moneyCol<CashFlowMonth>("transfer", "Transferências", (r) => r.transferInCents - r.transferOutCents)] : []),
    moneyCol("pin", "A receber (previsto)", (r) => r.projectedInCents),
    moneyCol("pout", "A pagar (previsto)", (r) => r.projectedOutCents),
    moneyCol("closing", "Saldo final", (r) => r.closingCents, { cell: (r) => <span className={cn("font-semibold", r.closingCents < 0 && "text-red-700")}>{formatCents(r.closingCents)}</span> }),
  ];
  const chartData = (data?.months ?? []).map((m) => ({ label: monthLabel(m.month), inCents: m.inCents + m.projectedInCents, outCents: m.outCents + m.projectedOutCents, closingCents: m.closingCents }));
  return (
    <ReportPage<CashFlowMonth>
      title="Fluxo de caixa"
      description="Realizado (pago) e previsto (em aberto, pelo vencimento), com o saldo de cada mês."
      icon={Landmark}
      back={BACK}
      filters={<ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, costCenter: true }} />}
      columns={columns}
      rows={data?.months}
      rowKey={(r) => r.month}
      totalsRow={data ? { month: "Total", openingCents: data.openingCents, inCents: data.months.reduce((s, m) => s + m.inCents, 0), outCents: data.months.reduce((s, m) => s + m.outCents, 0), transferInCents: data.months.reduce((s, m) => s + m.transferInCents, 0), transferOutCents: data.months.reduce((s, m) => s + m.transferOutCents, 0), projectedInCents: data.months.reduce((s, m) => s + m.projectedInCents, 0), projectedOutCents: data.months.reduce((s, m) => s + m.projectedOutCents, 0), closingCents: data.closingCents } : undefined}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => q.refetch()}
      fileName={`fluxo-de-caixa-${state.from}-a-${state.to}`}
      printSubtitle={periodText(state)}
      chart={
        <ChartCard title="Entradas, saídas e saldo" description="Entradas e saídas incluem o previsto." config={{ inCents: { label: "Entradas", color: INCOME_COLOR }, outCents: { label: "Saídas", color: EXPENSE_COLOR }, closingCents: { label: "Saldo final", color: CHART_SERIES[0] } }} loading={q.isLoading} empty={chartData.length === 0} heightClassName="h-72">
          <ComposedChart data={chartData}>
            <CartesianGrid vertical={false} stroke={CHART_GRID} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
            <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={48} fontSize={12} />
            <MoneyTooltip />
            <Bar dataKey="inCents" fill={INCOME_COLOR} radius={[3, 3, 0, 0]} />
            <Bar dataKey="outCents" fill={EXPENSE_COLOR} radius={[3, 3, 0, 0]} />
            <Line dataKey="closingCents" stroke={CHART_SERIES[0]} strokeWidth={2} dot={false} />
          </ComposedChart>
        </ChartCard>
      }
    />
  );
}

/* ───────── Centro de custo ───────── */

export function CostCenterReport() {
  const { state, set, defaults } = useReportFilters();
  const q = useReportQuery("cost-centers", (p) => reportsApi.costCenters(p as never), state);
  const data = q.data;
  const columns: ReportColumn<CostCenterRow>[] = [
    { id: "name", header: "Centro de custo", value: (r) => r.name, width: 32 },
    moneyCol("income", "Receitas", (r) => r.incomeCents),
    moneyCol("expense", "Despesas", (r) => r.expenseCents),
    moneyCol("result", "Resultado", (r) => r.resultCents, { cell: (r) => <span className={cn(r.resultCents < 0 && "text-red-700")}>{formatCents(r.resultCents)}</span> }),
    { id: "count", header: "Lançamentos", value: (r) => r.count, align: "right", width: 12 },
  ];
  const income = data?.totals.incomeCents ?? 0;
  const expense = data?.totals.expenseCents ?? 0;
  const top = (data?.rows ?? []).filter((r) => r.expenseCents > 0).slice(0, 10);
  return (
    <ReportPage<CostCenterRow>
      title="Por centro de custo"
      description="Receitas e despesas por centro, usando o rateio de cada lançamento."
      icon={Layers}
      back={BACK}
      filters={<ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, costCenter: true, basis: true }} />}
      columns={columns}
      rows={data?.rows}
      rowKey={(r) => r.costCenterId ?? "none"}
      totalsRow={data ? { costCenterId: null, name: "Total", incomeCents: income, expenseCents: expense, resultCents: income - expense, count: data.rows.reduce((s, r) => s + r.count, 0) } : undefined}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => q.refetch()}
      fileName={`centros-de-custo-${state.from}-a-${state.to}`}
      printSubtitle={periodText(state, state.basis)}
      chart={
        <ChartCard title="Despesas por centro de custo" config={{ expenseCents: { label: "Despesas", color: EXPENSE_COLOR } }} loading={q.isLoading} empty={top.length === 0} heightClassName={top.length > 5 ? "h-80" : "h-60"}>
          <BarChart data={top} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} stroke={CHART_GRID} />
            <XAxis type="number" tickFormatter={axisMoney} tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
            <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={false} fontSize={12} />
            <MoneyTooltip />
            <Bar dataKey="expenseCents" fill={EXPENSE_COLOR} radius={[0, 3, 3, 0]} />
          </BarChart>
        </ChartCard>
      }
    />
  );
}

/* ───────── Categoria ───────── */

export function CategoryReport() {
  const { state, set, defaults } = useReportFilters();
  const { kind, setKind } = useKindParam();
  const q = useReportQuery<ByCategoryData>("by-category", (p) => reportsApi.byCategory(p as never), state, { kind });
  const data = q.data;
  const columns: ReportColumn<CategoryRow>[] = [
    { id: "name", header: "Categoria", value: (r) => r.name, width: 38 },
    moneyCol("total", "Total", (r) => r.totalCents),
    { id: "share", header: "% do total", value: (r) => r.sharePct, print: (r) => `${r.sharePct}%`, cell: (r) => `${r.sharePct}%`, align: "right", width: 12 },
    { id: "count", header: "Lançamentos", value: (r) => r.count, align: "right", width: 12 },
  ];
  const color = kind === "INCOME" ? INCOME_COLOR : EXPENSE_COLOR;
  const top = (data?.rows ?? []).slice(0, 10);
  return (
    <ReportPage<CategoryRow>
      title="Por categoria"
      description="Quanto entrou ou saiu em cada categoria do plano de contas."
      icon={Tags}
      back={BACK}
      filters={<ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, costCenter: true, basis: true }} extra={[{ key: "kind", label: "Tipo", value: kind, options: KIND_OPTIONS, onChange: setKind, allLabel: false }]} />}
      columns={columns}
      rows={data?.rows}
      rowKey={(r) => r.categoryId ?? "none"}
      totalsRow={data ? { categoryId: null, name: "Total", groupName: "", totalCents: data.totalCents, count: data.rows.reduce((s, r) => s + r.count, 0), sharePct: data.totalCents ? 100 : 0 } : undefined}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => q.refetch()}
      fileName={`por-categoria-${kind === "INCOME" ? "receitas" : "despesas"}-${state.from}-a-${state.to}`}
      printSubtitle={`${kind === "INCOME" ? "Receitas" : "Despesas"} · ${periodText(state, state.basis)}`}
      chart={
        <ChartCard title={kind === "INCOME" ? "Maiores receitas por categoria" : "Maiores despesas por categoria"} config={{ totalCents: { label: "Total", color } }} loading={q.isLoading} empty={top.length === 0} heightClassName={top.length > 5 ? "h-80" : "h-60"}>
          <BarChart data={top} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} stroke={CHART_GRID} />
            <XAxis type="number" tickFormatter={axisMoney} tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
            <YAxis type="category" dataKey="name" width={140} tickLine={false} axisLine={false} fontSize={12} tickFormatter={(v: string) => v.split(" › ").pop() ?? v} />
            <MoneyTooltip />
            <Bar dataKey="totalCents" fill={color} radius={[0, 3, 3, 0]} />
          </BarChart>
        </ChartCard>
      }
    />
  );
}

/* ───────── Fornecedor ───────── */

export function SupplierReport() {
  const { state, set, defaults } = useReportFilters();
  const { kind, setKind } = useKindParam();
  const q = useReportQuery<BySupplierData>("by-supplier", (p) => reportsApi.bySupplier(p as never), state, { kind });
  const data = q.data;
  const columns: ReportColumn<SupplierRow>[] = [
    { id: "name", header: kind === "INCOME" ? "Contato" : "Fornecedor", value: (r) => r.name, width: 34 },
    { id: "document", header: "CPF/CNPJ", value: (r) => r.document ?? "", width: 18 },
    moneyCol("total", "Total", (r) => r.totalCents),
    { id: "share", header: "% do total", value: (r) => r.sharePct, print: (r) => `${r.sharePct}%`, cell: (r) => `${r.sharePct}%`, align: "right", width: 12 },
    { id: "count", header: "Lançamentos", value: (r) => r.count, align: "right", width: 12 },
    { id: "last", header: "Último", value: (r) => formatDate(r.lastDate), align: "right", width: 12 },
  ];
  return (
    <ReportPage<SupplierRow>
      title="Por fornecedor"
      description="Quanto foi pago (ou recebido) de cada contato."
      icon={Truck}
      back={BACK}
      filters={<ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, costCenter: true, basis: true }} extra={[{ key: "kind", label: "Tipo", value: kind, options: KIND_OPTIONS, onChange: setKind, allLabel: false }]} />}
      columns={columns}
      rows={data?.rows}
      rowKey={(r) => r.contactId ?? "none"}
      totalsRow={data ? { contactId: null, name: "Total", document: null, totalCents: data.totalCents, count: data.rows.reduce((s, r) => s + r.count, 0), lastDate: null, sharePct: data.totalCents ? 100 : 0 } : undefined}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => q.refetch()}
      fileName={`por-fornecedor-${state.from}-a-${state.to}`}
      printSubtitle={`${kind === "INCOME" ? "Receitas" : "Despesas"} · ${periodText(state, state.basis)}`}
    />
  );
}

/* ───────── Contribuições por membro ───────── */

export function MemberReport() {
  const { state, set, defaults } = useReportFilters();
  const q = useReportQuery("by-member", (p) => reportsApi.byMember(p as never), state);
  const data = q.data;
  const columns: ReportColumn<MemberRow>[] = [
    { id: "name", header: "Membro", value: (r) => r.name, width: 36 },
    moneyCol("total", "Total contribuído", (r) => r.totalCents),
    { id: "count", header: "Contribuições", value: (r) => r.count, align: "right", width: 14 },
    moneyCol("avg", "Média", (r) => r.averageCents),
    { id: "last", header: "Última", value: (r) => formatDate(r.lastDate), align: "right", width: 12 },
  ];
  return (
    <ReportPage<MemberRow>
      title="Contribuições por membro"
      description="Dizimistas e ofertantes identificados: total por pessoa no período."
      icon={Users}
      back={BACK}
      filters={<ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, basis: true }} />}
      columns={columns}
      rows={data?.rows}
      rowKey={(r) => r.memberId}
      totalsRow={data ? { memberId: "total", name: "Total", totalCents: data.totalCents, count: data.rows.reduce((s, r) => s + r.count, 0), averageCents: 0, lastDate: null } : undefined}
      isLoading={q.isLoading}
      error={q.error}
      onRetry={() => q.refetch()}
      fileName={`contribuicoes-por-membro-${state.from}-a-${state.to}`}
      printSubtitle={periodText(state, state.basis)}
      emptyText="Nenhuma receita com membro identificado no período."
    />
  );
}

export const REPORT_LIST = [
  { id: "dre", title: "DRE", description: "Receitas e despesas pela árvore do plano de contas, mês a mês.", icon: Scale, view: DreReport },
  { id: "fluxo", title: "Fluxo de caixa", description: "Realizado e previsto, com o saldo inicial e final de cada mês.", icon: Landmark, view: CashFlowReport },
  { id: "centros", title: "Por centro de custo", description: "Receitas e despesas de cada centro, com o rateio.", icon: Layers, view: CostCenterReport },
  { id: "categorias", title: "Por categoria", description: "Quanto entrou ou saiu em cada categoria.", icon: Tags, view: CategoryReport },
  { id: "fornecedores", title: "Por fornecedor", description: "Total pago a cada fornecedor.", icon: Truck, view: SupplierReport },
  { id: "membros", title: "Contribuições por membro", description: "Dizimistas e ofertantes: total por pessoa.", icon: Users, view: MemberReport },
] as const;
