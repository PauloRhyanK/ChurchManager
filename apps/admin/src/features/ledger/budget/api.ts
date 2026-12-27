import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/ledger";

export type BudgetStatus = "DRAFT" | "ACTIVE";

export interface BudgetSummary {
  id: string;
  year: number;
  name: string;
  status: BudgetStatus;
  branchId: string | null;
  branchName: string | null;
  incomeCents: number;
  expenseCents: number;
  updatedAt: string;
}

export interface GridRow {
  categoryId: string;
  costCenterId: string | null;
  /** 12 valores em centavos, janeiro a dezembro. */
  months: number[];
}

export interface BudgetGrid {
  budget: { id: string; year: number; name: string; status: BudgetStatus; branchId: string | null };
  rows: GridRow[];
}

export interface TrackingRow {
  categoryId: string;
  name: string;
  kind: "INCOME" | "EXPENSE";
  budget: number[];
  actual: number[];
}

export interface BudgetTracking {
  budget: BudgetGrid["budget"];
  costCenterId: string | null;
  rows: TrackingRow[];
}

export interface RemittanceRow {
  branchId: string | null;
  branchName: string;
  baseCents: number;
  dueCents: number;
  paidCents: number;
  openCents: number;
  balanceCents: number;
  generated: { entryId: string; status: string; amountCents: number; dueDate: string | null } | null;
}

export interface RemittanceReport {
  month: string;
  percentBps: number | null;
  categoryIds: string[];
  configured: boolean;
  hasCategory: boolean;
  hasBranches: boolean;
  total: RemittanceRow;
  rows: RemittanceRow[];
}

export interface RemittanceConfig {
  percentBps: number | null;
  categoryIds: string[];
  effectiveCategoryIds: string[];
  isDefault: boolean;
}

export const BUDGET_KEY = ["ledger", "budget"] as const;

export const budgetApi = {
  list: (year?: number) =>
    api.get<{ items: BudgetSummary[] }>(`${BASE}/budgets`, { params: year ? { year } : {} }).then((r) => r.data.items),
  create: (body: { year: number; name?: string; branchId?: string; copyFromBudgetId?: string }) =>
    api
      .post<{ id: string }>(`${BASE}/budgets`, {
        year: body.year,
        ...(body.name ? { name: body.name } : {}),
        ...(body.branchId ? { branchId: body.branchId } : {}),
        ...(body.copyFromBudgetId ? { copyFromBudgetId: body.copyFromBudgetId } : {}),
      })
      .then((r) => r.data),
  rename: (id: string, name: string) => api.patch(`${BASE}/budgets/${id}`, { name }).then((r) => r.data),
  remove: (id: string) => api.delete(`${BASE}/budgets/${id}`),
  grid: (id: string) => api.get<BudgetGrid>(`${BASE}/budgets/${id}/grid`).then((r) => r.data),
  putGrid: (id: string, rows: GridRow[]) =>
    api
      .put<{ id: string; lines: number }>(`${BASE}/budgets/${id}/grid`, {
        rows: rows.map((r) => ({
          categoryId: r.categoryId,
          ...(r.costCenterId ? { costCenterId: r.costCenterId } : {}),
          months: r.months,
        })),
      })
      .then((r) => r.data),
  actuals: (id: string, year: number) =>
    api.get<{ year: number; rows: { categoryId: string; months: number[] }[] }>(`${BASE}/budgets/${id}/actuals`, { params: { year } }).then((r) => r.data),
  tracking: (id: string, costCenterId?: string) =>
    api.get<BudgetTracking>(`${BASE}/budgets/${id}/tracking`, { params: costCenterId ? { costCenterId } : {} }).then((r) => r.data),
  activate: (id: string) => api.post(`${BASE}/budgets/${id}/activate`).then((r) => r.data),
  deactivate: (id: string) => api.post(`${BASE}/budgets/${id}/deactivate`).then((r) => r.data),
  branches: () => api.get<{ items: { id: string; name: string }[] }>(`${BASE}/reports/branches`).then((r) => r.data.items),

  remittanceConfig: () => api.get<RemittanceConfig>(`${BASE}/remittance/config`).then((r) => r.data),
  putRemittanceConfig: (body: { percentBps: number | null; categoryIds: string[] }) =>
    api.put<RemittanceConfig>(`${BASE}/remittance/config`, { percentBps: body.percentBps, categoryIds: body.categoryIds }).then((r) => r.data),
  remittanceReport: (month: string) => api.get<RemittanceReport>(`${BASE}/remittance/report`, { params: { month } }).then((r) => r.data),
  generateRemittance: (body: { month: string; accountId: string; branchId?: string | null; dueDate?: string }) =>
    api
      .post<{ entryId: string; created: boolean }>(`${BASE}/remittance/generate`, {
        month: body.month,
        accountId: body.accountId,
        ...(body.branchId ? { branchId: body.branchId } : {}),
        ...(body.dueDate ? { dueDate: body.dueDate } : {}),
      })
      .then((r) => r.data),
};
