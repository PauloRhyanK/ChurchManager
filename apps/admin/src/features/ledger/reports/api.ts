import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/ledger/reports";

export type Basis = "cash" | "competence";

export interface ReportParams {
  from?: string;
  to?: string;
  branchId?: string;
  accountId?: string;
  costCenterId?: string;
  basis?: Basis;
  kind?: "INCOME" | "EXPENSE";
}

export interface Period {
  from: string;
  to: string;
}

export interface OverviewData {
  period: Period;
  month: { receivedCents: number; paidCents: number; resultCents: number };
  totalBalanceCents: number;
  receivable30Cents: number;
  payable30Cents: number;
  overdueReceivableCents: number;
  overduePayableCents: number;
  overdueCount: number;
  monthly: { month: string; incomeCents: number; expenseCents: number; resultCents: number }[];
  expenseByCostCenter: { costCenterId: string | null; name: string; totalCents: number }[];
  expenseByCategory: { id: string | null; name: string; totalCents: number }[];
  accounts: { id: string; name: string; kind: string; balanceCents: number }[];
  upcoming: { id: string; kind: "INCOME" | "EXPENSE"; description: string; amountCents: number; dueDate: string | null; contactName: string | null }[];
  budget: { rows: { categoryId: string; name: string; kind: "INCOME" | "EXPENSE"; budgetCents: number; actualCents: number }[] } | null;
}

export interface DreLine {
  key: string;
  categoryId: string | null;
  name: string;
  kind: "INCOME" | "EXPENSE" | "RESULT";
  depth: number;
  isGroup: boolean;
  monthly: number[];
  totalCents: number;
}
export interface DreData {
  period: Period;
  basis: Basis;
  months: string[];
  lines: DreLine[];
}

export interface CashFlowMonth {
  month: string;
  openingCents: number;
  inCents: number;
  outCents: number;
  transferInCents: number;
  transferOutCents: number;
  projectedInCents: number;
  projectedOutCents: number;
  closingCents: number;
}
export interface CashFlowData {
  period: Period;
  openingCents: number;
  closingCents: number;
  months: CashFlowMonth[];
}

export interface CostCenterRow {
  costCenterId: string | null;
  name: string;
  incomeCents: number;
  expenseCents: number;
  resultCents: number;
  count: number;
}
export interface CostCentersData {
  period: Period;
  basis: Basis;
  rows: CostCenterRow[];
  totals: { incomeCents: number; expenseCents: number };
}

export interface CategoryRow {
  categoryId: string | null;
  name: string;
  groupName: string;
  totalCents: number;
  count: number;
  sharePct: number;
}
export interface ByCategoryData {
  period: Period;
  basis: Basis;
  kind: "INCOME" | "EXPENSE";
  totalCents: number;
  rows: CategoryRow[];
}

export interface SupplierRow {
  contactId: string | null;
  name: string;
  document: string | null;
  totalCents: number;
  count: number;
  lastDate: string | null;
  sharePct: number;
}
export interface BySupplierData {
  period: Period;
  basis: Basis;
  kind: "INCOME" | "EXPENSE";
  totalCents: number;
  rows: SupplierRow[];
}

export interface MemberRow {
  memberId: string;
  name: string;
  totalCents: number;
  count: number;
  lastDate: string | null;
  averageCents: number;
}
export interface ByMemberData {
  period: Period;
  basis: Basis;
  totalCents: number;
  memberCount: number;
  rows: MemberRow[];
}

export interface GroupRow {
  categoryId: string | null;
  name: string;
  totalCents: number;
  count: number;
}
export interface AccountabilityData {
  period: Period;
  basis: Basis;
  accounts: { id: string; name: string; kind: string; openingCents: number; closingCents: number }[];
  openingCents: number;
  closingCents: number;
  incomeCents: number;
  expenseCents: number;
  resultCents: number;
  incomeGroups: GroupRow[];
  expenseGroups: GroupRow[];
  topExpenses: { id: string; description: string; amountCents: number; date: string | null; categoryName: string | null; contactName: string | null }[];
}

function clean(params: ReportParams = {}) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

function get<T>(path: string, params?: ReportParams) {
  return api.get<T>(`${BASE}/${path}`, { params: clean(params) }).then((r) => r.data);
}

export const reportsApi = {
  branches: () => api.get<{ items: { id: string; name: string }[] }>(`${BASE}/branches`).then((r) => r.data.items),
  overview: (p?: ReportParams) => get<OverviewData>("overview", p),
  dre: (p?: ReportParams) => get<DreData>("dre", p),
  cashFlow: (p?: ReportParams) => get<CashFlowData>("cash-flow", p),
  costCenters: (p?: ReportParams) => get<CostCentersData>("cost-centers", p),
  byCategory: (p?: ReportParams) => get<ByCategoryData>("by-category", p),
  bySupplier: (p?: ReportParams) => get<BySupplierData>("by-supplier", p),
  byMember: (p?: ReportParams) => get<ByMemberData>("by-member", p),
  accountability: (p?: ReportParams) => get<AccountabilityData>("accountability", p),
};

/** "2026-03" → "mar/26". */
export function monthLabel(key: string) {
  if (!/^\d{4}-\d{2}$/.test(key)) return key;
  const [y, m] = key.split("-").map(Number);
  const name = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1))).replace(".", "");
  return `${name}/${String(y).slice(2)}`;
}
