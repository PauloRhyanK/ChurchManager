import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/members";

export interface MonthCount { month: string; total: number }
export interface MembersReport {
  range: { from: string; to: string };
  totals: { people: number; active: number };
  byStatus: { key: string; label: string; total: number }[];
  byBranch: { label: string; total: number; members: number }[];
  ageSex: { label: string; male: number; female: number; unknown: number; total: number }[];
  newMembers: MonthCount[];
  baptisms: { total: number; months: MonthCount[] };
  visitors: { total: number; converted: number; rate: number; months: { month: string; visitors: number; converted: number }[] };
  ministries: { id: string; label: string; total: number; leaders: number }[];
}

export interface BirthdayItem {
  id: string;
  name: string;
  fullName: string;
  status: string;
  date: string;
  day: number;
  month: number;
  daysUntil: number;
  years: number;
  phone: string | null;
  whatsapp: boolean;
  photoUrl: string | null;
}
export interface BirthdaysResult {
  kind: "BIRTH" | "WEDDING" | "BAPTISM";
  period: "today" | "week" | "month";
  month: number;
  today: string;
  items: BirthdayItem[];
}

export interface CardItem {
  id: string;
  name: string;
  fullName: string;
  registrationNumber: number | null;
  title: string | null;
  branch: string | null;
  status: string;
  membershipDate: string | null;
  photoUrl: string | null;
}

export const reportsApi = {
  summary: async (params: { from?: string; to?: string; branchId?: string }): Promise<MembersReport> =>
    (await api.get(`${BASE}/reports/summary`, { params })).data,
  birthdays: async (params: { period: string; kind: string; month?: number }): Promise<BirthdaysResult> =>
    (await api.get(`${BASE}/birthdays`, { params })).data,
  cards: async (params: { ids?: string; status?: string; branchId?: string }): Promise<{ church: { name: string }; items: CardItem[] }> =>
    (await api.get(`${BASE}/cards`, { params })).data,
};
