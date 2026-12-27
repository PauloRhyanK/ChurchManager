import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Target, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";
import { EmptyState, StatGrid, StatusBadge } from "@/components/kit";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatCents } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useLedgerLookups } from "../shared";
import { MONTH_NAMES } from "../payables/dates";
import { BUDGET_KEY, budgetApi, type BudgetGrid, type TrackingRow } from "./api";

const ALL = "__all__";
const sumRange = (a: number[], from: number, to: number) => a.slice(from, to + 1).reduce((x, y) => x + y, 0);

function pctOf(actual: number, budget: number): number | null {
  if (budget <= 0) return actual > 0 ? Infinity : null;
  return (actual / budget) * 100;
}

function Bar({ pct, kind }: { pct: number | null; kind: "INCOME" | "EXPENSE" }) {
  if (pct === null) return <span className="text-xs text-muted-foreground">—</span>;
  const shown = Number.isFinite(pct) ? Math.round(pct) : null;
  const w = Math.min(100, Number.isFinite(pct) ? pct : 100);
  const color =
    kind === "INCOME"
      ? pct >= 100
        ? "bg-emerald-500"
        : "bg-sky-500"
      : pct > 100
        ? "bg-red-500"
        : pct >= 90
          ? "bg-amber-500"
          : "bg-emerald-500";
  return (
    <div className="flex min-w-[110px] items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", color)} style={{ width: `${w}%` }} />
      </div>
      <span className="w-12 text-right text-xs tabular-nums">{shown === null ? "sem orç." : `${shown}%`}</span>
    </div>
  );
}

function Alert({ pct, kind }: { pct: number | null; kind: "INCOME" | "EXPENSE" }) {
  if (kind !== "EXPENSE" || pct === null) return null;
  if (!Number.isFinite(pct)) return <StatusBadge label="Sem orçamento" tone="warning" icon={AlertTriangle} />;
  if (pct > 100) return <StatusBadge label="Estourou" tone="danger" icon={AlertTriangle} />;
  if (pct >= 90) return <StatusBadge label="Atenção" tone="warning" icon={AlertTriangle} />;
  return null;
}

export function TrackingView({ grid }: { grid: BudgetGrid }) {
  const { data: lookups } = useLedgerLookups();
  const nowMonth = new Date().getFullYear() === grid.budget.year ? new Date().getMonth() : 11;
  const [month, setMonth] = useState(String(nowMonth));
  const [mode, setMode] = useState<"month" | "cumulative">("cumulative");
  const [cc, setCc] = useState("");
  const q = useQuery({
    queryKey: [...BUDGET_KEY, "tracking", grid.budget.id, cc],
    queryFn: () => budgetApi.tracking(grid.budget.id, cc || undefined),
  });
  const m = Number(month);
  const lo = mode === "month" ? m : 0;
  const view = (r: TrackingRow) => {
    const b = sumRange(r.budget, lo, m);
    const a = sumRange(r.actual, lo, m);
    return { b, a, left: b - a, pct: pctOf(a, b) };
  };
  const rows = q.data?.rows ?? [];
  const tot = (kind: "INCOME" | "EXPENSE") =>
    rows.filter((r) => r.kind === kind).reduce((acc, r) => {
      const v = view(r);
      return { b: acc.b + v.b, a: acc.a + v.a };
    }, { b: 0, a: 0 });
  const inc = tot("INCOME");
  const exp = tot("EXPENSE");
  const label = `${mode === "month" ? "" : "até "}${MONTH_NAMES[m]}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={month} onValueChange={setMonth}>
          <SelectTrigger className="w-40 capitalize" aria-label="Mês">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MONTH_NAMES.map((n, i) => (
              <SelectItem key={n} value={String(i)} className="capitalize">
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup type="single" value={mode} onValueChange={(v) => v && setMode(v as typeof mode)} variant="outline" aria-label="Período">
          <ToggleGroupItem value="month">Mês</ToggleGroupItem>
          <ToggleGroupItem value="cumulative">Acumulado</ToggleGroupItem>
        </ToggleGroup>
        <Select value={cc || ALL} onValueChange={(v) => setCc(v === ALL ? "" : v)}>
          <SelectTrigger className="w-52" aria-label="Centro de custo">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todos os centros de custo</SelectItem>
            {(lookups?.costCenters ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <StatGrid
        loading={q.isLoading}
        columns={4}
        items={[
          { title: `Entradas orçadas (${label})`, value: formatCents(inc.b), icon: Target },
          { title: "Entradas realizadas", value: formatCents(inc.a), icon: TrendingUp, change: inc.b ? `${Math.round((inc.a / inc.b) * 100)}% do orçado` : undefined, changeType: inc.a >= inc.b ? "positive" : "neutral" },
          { title: `Saídas orçadas (${label})`, value: formatCents(exp.b), icon: Target },
          {
            title: "Saídas realizadas",
            value: formatCents(exp.a),
            icon: TrendingDown,
            change: exp.b ? `${Math.round((exp.a / exp.b) * 100)}% do orçado` : undefined,
            changeType: exp.b && exp.a > exp.b ? "negative" : exp.b && exp.a / exp.b >= 0.9 ? "neutral" : "positive",
          },
        ]}
      />

      {q.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState title="Nada para acompanhar" description="Preencha o planejamento ou registre lançamentos neste ano." icon={CheckCircle2} />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Categoria</th>
                <th className="px-3 py-2 text-right font-medium">Orçado</th>
                <th className="px-3 py-2 text-right font-medium">Realizado</th>
                <th className="px-3 py-2 text-right font-medium">A realizar</th>
                <th className="px-3 py-2 text-left font-medium">Atingimento</th>
              </tr>
            </thead>
            <tbody>
              {(["INCOME", "EXPENSE"] as const).map((kind) => {
                const list = rows.filter((r) => r.kind === kind);
                if (!list.length) return null;
                const t = kind === "INCOME" ? inc : exp;
                return (
                  <FragmentGroup key={kind} title={kind === "INCOME" ? "Entradas" : "Saídas"}>
                    {list.map((r) => {
                      const v = view(r);
                      return (
                        <tr key={r.categoryId} className="border-t">
                          <td className="px-3 py-2">
                            <span className="mr-2">{r.name}</span>
                            <Alert pct={v.pct} kind={kind} />
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatCents(v.b)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatCents(v.a)}</td>
                          <td className={cn("px-3 py-2 text-right tabular-nums", v.left < 0 && kind === "EXPENSE" && "text-red-600")}>{formatCents(v.left)}</td>
                          <td className="px-3 py-2">
                            <Bar pct={v.pct} kind={kind} />
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="border-t bg-muted/30 font-semibold">
                      <td className="px-3 py-2">Total de {kind === "INCOME" ? "entradas" : "saídas"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCents(t.b)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCents(t.a)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCents(t.b - t.a)}</td>
                      <td className="px-3 py-2">
                        <Bar pct={pctOf(t.a, t.b)} kind={kind} />
                      </td>
                    </tr>
                  </FragmentGroup>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FragmentGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <tr className="border-t bg-muted/20">
        <td colSpan={5} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </td>
      </tr>
      {children}
    </>
  );
}
