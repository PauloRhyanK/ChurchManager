import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  BarChart3,
  CalendarClock,
  CalendarX2,
  Scale,
  Wallet,
} from "lucide-react";
import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
import { ChartCard, CHART_AXIS, CHART_GRID, CHART_SERIES, FilterBar, IconButton, PageShell, StatGrid, type StatItem } from "@/components/kit";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate, monthRange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LEDGER_KEY } from "../shared";
import { reportsApi, monthLabel, type OverviewData } from "../reports/api";
import { MoneyTooltip, axisMoney, percentOf, seriesColor } from "../reports/charts";
import { useBranches } from "../reports/filters";

const INCOME_COLOR = CHART_SERIES[2];
const EXPENSE_COLOR = CHART_SERIES[1];
const MONTHLY_CONFIG = {
  incomeCents: { label: "Receitas", color: INCOME_COLOR },
  expenseCents: { label: "Despesas", color: EXPENSE_COLOR },
};

function Section({ title, action, children, className }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn("border-0 shadow-sm", className)}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function BreakdownCard({ title, rows }: { title: string; rows: { name: string; totalCents: number }[] | undefined }) {
  const top = (rows ?? []).slice(0, 7);
  const rest = (rows ?? []).slice(7).reduce((s, r) => s + r.totalCents, 0);
  const data = [...top, ...(rest > 0 ? [{ name: "Outros", totalCents: rest }] : [])];
  const total = data.reduce((s, r) => s + r.totalCents, 0);
  const config = Object.fromEntries(data.map((r, i) => [`s${i}`, { label: r.name, color: seriesColor(i) }]));
  return (
    <ChartCard
      title={title}
      className="min-w-0"
      config={config}
      empty={data.length === 0}
      emptyText="Sem despesas pagas no período."
      heightClassName="h-56"
      footer={
        <ul className="space-y-1.5">
          {data.map((r, i) => (
            <li key={r.name} className="flex items-center gap-2 text-sm">
              <span className="h-2.5 w-2.5 flex-none rounded-sm" style={{ background: seriesColor(i) }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="tabular-nums text-muted-foreground">{percentOf(r.totalCents, total)}</span>
              <span className="w-24 text-right font-medium tabular-nums">{formatCents(r.totalCents)}</span>
            </li>
          ))}
        </ul>
      }
    >
      <PieChart>
        <MoneyTooltip labels={Object.fromEntries(data.map((r, i) => [`s${i}`, r.name]))} />
        <Pie data={data.map((r, i) => ({ key: `s${i}`, name: `s${i}`, value: r.totalCents }))} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85} paddingAngle={2}>
          {data.map((r, i) => (
            <Cell key={r.name} fill={seriesColor(i)} />
          ))}
        </Pie>
      </PieChart>
    </ChartCard>
  );
}

export default function OverviewPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const branches = useBranches();
  const def = useMemo(() => monthRange(0), []);
  const from = params.get("from") ?? def.from;
  const to = params.get("to") ?? def.to;
  const branchId = params.get("branchId") ?? "";
  const set = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...LEDGER_KEY, "reports", "overview", from, to, branchId],
    queryFn: () => reportsApi.overview({ from, to, branchId }),
  });

  const stats: StatItem[] = data
    ? [
        { title: "Recebido no período", value: formatCents(data.month.receivedCents), icon: ArrowUpCircle, iconColor: "bg-emerald-100 text-emerald-700", hint: "Receitas pagas (base caixa) dentro do período." },
        { title: "Pago no período", value: formatCents(data.month.paidCents), icon: ArrowDownCircle, iconColor: "bg-orange-100 text-orange-700", hint: "Despesas pagas (base caixa) dentro do período." },
        {
          title: "Resultado",
          value: formatCents(data.month.resultCents),
          icon: Scale,
          changeType: data.month.resultCents >= 0 ? "positive" : "negative",
          change: data.month.resultCents >= 0 ? "Sobrou no período" : "Gastou mais do que recebeu",
        },
        { title: "Saldo das contas", value: formatCents(data.totalBalanceCents), icon: Wallet, href: "/financeiro/contas", hint: "Soma dos saldos atuais das contas e caixas ativos." },
        { title: "A receber em 30 dias", value: formatCents(data.receivable30Cents), icon: CalendarClock, href: "/financeiro/agenda", iconColor: "bg-emerald-100 text-emerald-700" },
        { title: "A pagar em 30 dias", value: formatCents(data.payable30Cents), icon: CalendarClock, href: "/financeiro/agenda", iconColor: "bg-orange-100 text-orange-700" },
        { title: "Vencidos a receber", value: formatCents(data.overdueReceivableCents), icon: CalendarX2, href: "/financeiro/agenda", iconColor: "bg-red-100 text-red-700", hint: "Receitas abertas com vencimento antes de hoje." },
        { title: "Vencidos a pagar", value: formatCents(data.overduePayableCents), icon: AlertTriangle, href: "/financeiro/agenda", iconColor: "bg-red-100 text-red-700", hint: "Despesas abertas com vencimento antes de hoje." },
      ]
    : [];

  return (
    <PageShell
      title="Visão geral"
      description="Como está o caixa da igreja."
      icon={Wallet}
      actions={<IconButton icon={BarChart3} label="Relatórios" variant="outline" onClick={() => navigate("/financeiro/relatorios")} />}
    >
      <FilterBar
        period={{ value: { from, to }, onChange: (r) => set({ from: r.from, to: r.to }) }}
        selects={
          branches.length > 0
            ? [{ key: "branchId", label: "Filial", value: branchId, options: branches.map((b) => ({ value: b.id, label: b.name })), onChange: (v) => set({ branchId: v }), allLabel: "Todas as filiais" }]
            : []
        }
        hasActiveFilters={Boolean(branchId || params.get("from") || params.get("to"))}
        onClear={() => set({ from: "", to: "", branchId: "" })}
      />

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {getApiErrorMessage(error)}{" "}
          <button type="button" className="underline" onClick={() => refetch()}>
            Tentar novamente
          </button>
        </div>
      ) : (
        <>
          <StatGrid items={stats} loading={isLoading} columns={3} className="2xl:grid-cols-4" />
          <Content data={data} loading={isLoading} />
        </>
      )}
    </PageShell>
  );
}

function Content({ data, loading }: { data: OverviewData | undefined; loading: boolean }) {
  const monthly = (data?.monthly ?? []).map((m) => ({ ...m, label: monthLabel(m.month) }));
  const hasMonthly = monthly.some((m) => m.incomeCents > 0 || m.expenseCents > 0);
  const costCenters = (data?.expenseByCostCenter ?? []).slice(0, 8);
  const ccConfig = { totalCents: { label: "Despesas", color: EXPENSE_COLOR } };
  return (
    <>
      <ChartCard
        title="Receitas × despesas"
        description="Últimos 12 meses, pelo que foi pago."
        config={MONTHLY_CONFIG}
        loading={loading}
        empty={!hasMonthly}
        heightClassName="h-72"
      >
        <BarChart data={monthly} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
          <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={48} fontSize={12} />
          <MoneyTooltip />
          <Bar dataKey="incomeCents" fill={INCOME_COLOR} radius={[3, 3, 0, 0]} />
          <Bar dataKey="expenseCents" fill={EXPENSE_COLOR} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownCard title="Despesas por categoria" rows={data?.expenseByCategory} />
        <ChartCard
          title="Despesas por centro de custo"
          className="min-w-0"
          config={ccConfig}
          loading={loading}
          empty={costCenters.length === 0}
          emptyText="Sem despesas pagas no período."
          heightClassName={costCenters.length > 4 ? "h-72" : "h-56"}
        >
          <BarChart data={costCenters} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} stroke={CHART_GRID} />
            <XAxis type="number" tickFormatter={axisMoney} tickLine={false} axisLine={{ stroke: CHART_AXIS }} fontSize={12} />
            <YAxis type="category" dataKey="name" width={110} tickLine={false} axisLine={false} fontSize={12} />
            <MoneyTooltip />
            <Bar dataKey="totalCents" fill={EXPENSE_COLOR} radius={[0, 3, 3, 0]} />
          </BarChart>
        </ChartCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section className="min-w-0" title="Saldo por conta" action={<Link to="/financeiro/contas" className="text-sm text-primary hover:underline">Ver contas</Link>}>
          {(data?.accounts ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{loading ? "Carregando…" : "Nenhuma conta cadastrada."}</p>
          ) : (
            <ul className="divide-y">
              {data!.accounts.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate">{a.name}</span>
                  <span className={cn("font-medium tabular-nums", a.balanceCents < 0 && "text-red-700")}>{formatCents(a.balanceCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section className="min-w-0" title="Próximos vencimentos" action={<Link to="/financeiro/agenda" className="text-sm text-primary hover:underline">Ver agenda</Link>}>
          {(data?.upcoming ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{loading ? "Carregando…" : "Nada a vencer."}</p>
          ) : (
            <ul className="divide-y">
              {data!.upcoming.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate">{e.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(e.dueDate)}
                      {e.contactName ? ` · ${e.contactName}` : ""}
                    </p>
                  </div>
                  <span className={cn("flex-none font-medium tabular-nums", e.kind === "INCOME" ? "text-emerald-700" : "text-red-700")}>
                    {e.kind === "INCOME" ? "+" : "−"} {formatCents(e.amountCents)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {data?.budget && (
        <Section title="Orçado × realizado" action={<Link to="/financeiro/orcamento" className="text-sm text-primary hover:underline">Ver orçamento</Link>}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Categoria</th>
                  <th className="px-3 py-2 text-right font-medium">Orçado</th>
                  <th className="px-3 py-2 text-right font-medium">Realizado</th>
                  <th className="py-2 pl-3 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody>
                {data.budget.rows.map((r) => {
                  const over = r.kind === "EXPENSE" ? r.actualCents > r.budgetCents : false;
                  return (
                    <tr key={r.categoryId} className="border-b last:border-0">
                      <td className="py-2 pr-3">{r.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCents(r.budgetCents)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCents(r.actualCents)}</td>
                      <td className={cn("py-2 pl-3 text-right tabular-nums", over && "font-medium text-red-700")}>{percentOf(r.actualCents, r.budgetCents)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
