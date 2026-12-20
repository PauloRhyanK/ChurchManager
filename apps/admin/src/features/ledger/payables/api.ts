import { api } from "@/lib/api";
import type { LedgerEntry, Paged } from "../shared";

const BASE = "/admin/tenants/me/ledger";

function clean(params: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

export type AgendaTabKey = "payable" | "receivable" | "overdue" | "paid";

export interface AgendaResponse {
  items: LedgerEntry[];
  count: number;
  totalCents: number;
  truncated: boolean;
  today: string;
}

interface Bucket {
  count: number;
  amountCents: number;
}
export interface PayablesSummary {
  today: string;
  dueToday: { expense: Bucket; income: Bucket };
  next7: { expense: Bucket; income: Bucket };
  overdue: { expense: Bucket; income: Bucket };
  toApprove: Bucket;
}

export interface PendingApprovals {
  items: LedgerEntry[];
  count: number;
  totalCents: number;
}

export interface CloseCell {
  month: number;
  state: "CLOSED" | "OPEN" | "FUTURE";
  closingBalanceCents: number | null;
  closedByName: string | null;
  closedAt: string | null;
  pendingApprovals: number;
  canClose: boolean;
  blockReason: string | null;
}
export interface CloseGrid {
  year: number;
  currentYear: number;
  currentMonth: number;
  accounts: { id: string; name: string; kind: string; months: CloseCell[] }[];
}
export interface CloseHistoryItem {
  id: string;
  action: "CLOSE" | "REOPEN";
  accountId: string | null;
  accountName: string | null;
  year: number | null;
  month: number | null;
  reason: string | null;
  actorName: string | null;
  closingBalanceCents: number | null;
  createdAt: string;
}

/** Cliente HTTP de A pagar e receber, aprovação e fechamento. Corpos montados campo a campo. */
export const payablesApi = {
  agenda: (params: Record<string, unknown>) => api.get<AgendaResponse>(`${BASE}/payables/agenda`, { params: clean(params) }).then((r) => r.data),
  summary: () => api.get<PayablesSummary>(`${BASE}/payables/summary`).then((r) => r.data),
  approvals: () => api.get<PendingApprovals>(`${BASE}/payables/approvals`).then((r) => r.data),
  approve: (id: string) => api.post<LedgerEntry>(`${BASE}/payables/approvals/${id}/approve`).then((r) => r.data),
  reject: (id: string, reason: string) => api.post<LedgerEntry>(`${BASE}/payables/approvals/${id}/reject`, { reason }).then((r) => r.data),

  closeGrid: (year: number) => api.get<CloseGrid>(`${BASE}/period-closes`, { params: { year } }).then((r) => r.data),
  closeHistory: (params: { page?: number; limit?: number; accountId?: string }) =>
    api.get<Paged<CloseHistoryItem>>(`${BASE}/period-closes/history`, { params: clean(params) }).then((r) => r.data),
  closePeriod: (body: { accountId: string; year: number; month: number }) =>
    api.post(`${BASE}/period-closes/close`, { accountId: body.accountId, year: body.year, month: body.month }).then((r) => r.data),
  reopenPeriod: (body: { accountId: string; year: number; month: number; reason: string }) =>
    api
      .post(`${BASE}/period-closes/reopen`, { accountId: body.accountId, year: body.year, month: body.month, reason: body.reason })
      .then((r) => r.data),
};

export const PAYABLES_KEY = ["ledger", "payables"] as const;
