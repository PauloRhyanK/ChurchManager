import { api } from "@/lib/api";
import type { LedgerPaymentMethod, Paged } from "../shared";

const BASE = "/admin/tenants/me/ledger";

function clean(params: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

export type CountStatus = "DRAFT" | "COUNTED" | "CONFERRED" | "POSTED" | "CANCELED";

export interface TitheMeta {
  titheCategoryId: string | null;
  offeringCategoryId: string | null;
  branches: { id: string; name: string; isHeadquarters: boolean }[];
}

export interface QuickTithe {
  id: string;
  status: "OPEN" | "PAID" | "CANCELED";
  date: string;
  description: string;
  amountCents: number;
  categoryId: string | null;
  categoryName: string | null;
  paymentMethod: LedgerPaymentMethod | null;
  accountId: string;
  accountName: string;
  memberId: string | null;
  memberName: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface QuickDay {
  date: string;
  items: QuickTithe[];
  count: number;
  totalCents: number;
}

export interface Contributor {
  memberId: string;
  name: string;
  totalCents: number;
  count: number;
  lastTitheDate: string | null;
  lastContributionDate: string | null;
  monthsLast12: number;
}

export interface Statement {
  year: number;
  church: { name: string; document: string | null; address: string | null; phone: string | null; email: string | null };
  member: { id: string; name: string; cpfMasked: string | null };
  entries: { id: string; date: string; description: string; categoryName: string; paymentMethod: string | null; amountCents: number }[];
  byCategory: { categoryName: string; totalCents: number }[];
  totalCents: number;
  issuedAt: string;
}

export interface CountListItem {
  id: string;
  title: string;
  status: CountStatus;
  occurredAt: string;
  accountName: string;
  counterOneName: string | null;
  counterTwoName: string | null;
  countedTotalCents: number;
  conferredTotalCents: number | null;
  differenceCents: number | null;
  lineCount: number;
}

export interface CountLine {
  id: string;
  categoryId: string;
  categoryName: string;
  paymentMethod: LedgerPaymentMethod;
  amountCents: number;
  memberId: string | null;
  memberName: string | null;
  envelopeNumber: string | null;
  costCenterId: string | null;
  costCenterName: string | null;
  note: string | null;
}

export interface CashCount extends Omit<CountListItem, "lineCount"> {
  worshipServiceId: string | null;
  worshipServiceName: string | null;
  branchId: string | null;
  branchName: string | null;
  accountId: string;
  counterOneId: string | null;
  counterTwoId: string | null;
  differenceReason: string | null;
  notes: string | null;
  postedAt: string | null;
  linesTotalCents: number;
  lines: CountLine[];
  byMethod: { paymentMethod: LedgerPaymentMethod; label: string; totalCents: number }[];
  byCategory: { categoryId: string; categoryName: string; totalCents: number }[];
}

export const tithesApi = {
  meta: () => api.get<TitheMeta>(`${BASE}/tithes/meta`).then((r) => r.data),
  day: (date: string) => api.get<QuickDay>(`${BASE}/tithes/entries`, { params: { date } }).then((r) => r.data),
  createQuick: (body: Record<string, unknown>) => api.post<QuickTithe>(`${BASE}/tithes/entries`, body).then((r) => r.data),
  undoQuick: (id: string) => api.post<QuickTithe>(`${BASE}/tithes/entries/${id}/undo`, {}).then((r) => r.data),
  contributors: (params: Record<string, unknown>) =>
    api
      .get<Paged<Contributor> & { summary: { totalCents: number; contributors: number } }>(`${BASE}/tithes/members`, { params: clean(params) })
      .then((r) => r.data),
  statement: (memberId: string, year: number) =>
    api.get<Statement>(`${BASE}/tithes/members/${memberId}/statement`, { params: { year } }).then((r) => r.data),
  statements: (params: Record<string, unknown>) =>
    api.get<{ year: number; items: Statement[]; truncated: boolean }>(`${BASE}/tithes/statements`, { params: clean(params) }).then((r) => r.data),

  counts: (params: Record<string, unknown>) => api.get<Paged<CountListItem>>(`${BASE}/cash-counts`, { params: clean(params) }).then((r) => r.data),
  count: (id: string) => api.get<CashCount>(`${BASE}/cash-counts/${id}`).then((r) => r.data),
  worshipServices: () =>
    api.get<{ items: { id: string; name: string; date: string; startTime: string }[] }>(`${BASE}/cash-counts/worship-services`).then((r) => r.data.items),
  createCount: (body: Record<string, unknown>) => api.post<CashCount>(`${BASE}/cash-counts`, body).then((r) => r.data),
  putLines: (id: string, lines: Record<string, unknown>[]) => api.put<CashCount>(`${BASE}/cash-counts/${id}/lines`, { lines }).then((r) => r.data),
  confer: (id: string, body: Record<string, unknown>) => api.post<CashCount>(`${BASE}/cash-counts/${id}/confer`, body).then((r) => r.data),
  postCount: (id: string) => api.post<CashCount>(`${BASE}/cash-counts/${id}/post`, {}).then((r) => r.data),
  cancelCount: (id: string, reason: string, posted: boolean) =>
    api.post<CashCount>(`${BASE}/cash-counts/${id}/${posted ? "cancel-posted" : "cancel"}`, { reason }).then((r) => r.data),
};
