import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { FilterBar, type FilterSelectConfig } from "@/components/kit";
import { useQuery } from "@tanstack/react-query";
import { monthRange, toDateInputValue, type DateRange } from "@/lib/format";
import { LEDGER_KEY, useLedgerLookups } from "../shared";
import { reportsApi, type Basis, type ReportParams } from "./api";

/** Filiais ativas para o filtro. */
export function useBranches() {
  const q = useQuery({ queryKey: [...LEDGER_KEY, "reports", "branches"], queryFn: reportsApi.branches, staleTime: 60_000 });
  return q.data ?? [];
}

export const BASIS_OPTIONS = [
  { value: "cash", label: "Base caixa (pago)" },
  { value: "competence", label: "Base competência" },
];

/** Período padrão dos relatórios: o ano corrente (o da visão geral é o mês). */
export function yearRange(): DateRange {
  const y = new Date().getFullYear();
  return { from: toDateInputValue(new Date(y, 0, 1)), to: toDateInputValue(new Date(y, 11, 31)) };
}

export interface ReportFilterState extends ReportParams {
  from: string;
  to: string;
  basis: Basis;
}

/** Filtros dos relatórios guardados na URL (o link leva aos mesmos números). */
export function useReportFilters(defaults: DateRange = yearRange()) {
  const [params, setParams] = useSearchParams();
  const state: ReportFilterState = useMemo(
    () => ({
      from: params.get("from") ?? defaults.from,
      to: params.get("to") ?? defaults.to,
      branchId: params.get("branchId") ?? "",
      accountId: params.get("accountId") ?? "",
      costCenterId: params.get("costCenterId") ?? "",
      basis: params.get("basis") === "competence" ? "competence" : "cash",
    }),
    [params, defaults.from, defaults.to],
  );
  const set = useCallback(
    (patch: Record<string, string>) => {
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
    },
    [setParams],
  );
  return { state, set, defaults };
}

interface ReportFiltersProps {
  state: ReportFilterState;
  set: (patch: Record<string, string>) => void;
  defaults: DateRange;
  /** Quais filtros mostrar além do período e da filial. */
  show?: { account?: boolean; costCenter?: boolean; basis?: boolean };
  /** Filtros específicos do relatório. */
  extra?: FilterSelectConfig[];
}

/** Período, filial, conta, centro de custo e base (caixa ou competência). */
export function ReportFilters({ state, set, defaults, show = {}, extra = [] }: ReportFiltersProps) {
  const branches = useBranches();
  const { data: lookups } = useLedgerLookups();
  const selects: FilterSelectConfig[] = [];
  if (branches.length > 0) {
    selects.push({
      key: "branchId",
      label: "Filial",
      value: state.branchId ?? "",
      options: branches.map((b) => ({ value: b.id, label: b.name })),
      onChange: (v) => set({ branchId: v }),
      allLabel: "Todas as filiais",
    });
  }
  if (show.account) {
    selects.push({
      key: "accountId",
      label: "Conta",
      value: state.accountId ?? "",
      options: (lookups?.accounts ?? []).map((a) => ({ value: a.id, label: a.name })),
      onChange: (v) => set({ accountId: v }),
      allLabel: "Todas as contas",
    });
  }
  if (show.costCenter) {
    selects.push({
      key: "costCenterId",
      label: "Centro de custo",
      value: state.costCenterId ?? "",
      options: (lookups?.costCenters ?? []).map((c) => ({ value: c.id, label: c.name })),
      onChange: (v) => set({ costCenterId: v }),
      allLabel: "Todos os centros",
    });
  }
  if (show.basis) {
    selects.push({
      key: "basis",
      label: "Base",
      value: state.basis,
      options: BASIS_OPTIONS,
      onChange: (v) => set({ basis: v === "competence" ? "competence" : "" }),
      allLabel: false,
    });
  }
  selects.push(...extra);
  const active = Boolean(
    state.branchId || state.accountId || state.costCenterId || state.basis !== "cash" || state.from !== defaults.from || state.to !== defaults.to,
  );
  return (
    <FilterBar
      period={{ value: { from: state.from, to: state.to }, onChange: (r) => set({ from: r.from, to: r.to }), allowAll: false }}
      selects={selects}
      hasActiveFilters={active}
      onClear={() => set({ from: "", to: "", branchId: "", accountId: "", costCenterId: "", basis: "" })}
    />
  );
}

/** Texto de impressão: "01/01/2026 a 31/12/2026 · base caixa". */
export function periodText(period: { from: string; to: string }, basis?: Basis) {
  const f = (d: string) => d.split("-").reverse().join("/");
  return `${f(period.from)} a ${f(period.to)}${basis ? ` · ${basis === "cash" ? "base caixa" : "base competência"}` : ""}`;
}

export { monthRange };
