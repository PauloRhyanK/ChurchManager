import { api } from "@/lib/api";
import type { Paged } from "@/components/kit";

const BASE = "/admin/tenants/me/members";

export interface DupBrief {
  id: string;
  fullName: string;
  cpf: string | null;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  status: string;
  registrationNumber: number | null;
}
export interface DupItem {
  id: string;
  score: number;
  reason: string;
  status: "PENDING" | "MERGED" | "DISMISSED";
  a: DupBrief;
  b: DupBrief;
}
export interface DupSide {
  id: string;
  fields: Record<string, string | boolean | null>;
  links: Record<"relationships" | "ministries" | "timeline" | "consents" | "payers" | "registrations" | "entries", number>;
}
export interface DupDetail {
  id: string;
  score: number;
  reason: string;
  status: string;
  a: DupSide;
  b: DupSide;
}

export interface LinkItem {
  id: string;
  sourceType: "PAYER_PROFILE" | "EVENT_REGISTRATION";
  matchBy: "CPF" | "LEGACY_USER" | "EMAIL_NAME";
  status: string;
  member: { id: string; fullName: string; email: string | null };
  source: { name: string; email: string; detail: string };
}
export interface LinkSummary {
  pending: Record<"CPF" | "LEGACY_USER" | "EMAIL_NAME", number>;
  orphanPayers: number;
}

export const duplicatesApi = {
  list: async (params: Record<string, unknown>): Promise<Paged<DupItem>> =>
    (await api.get(`${BASE}/duplicates`, { params })).data,
  scan: async (): Promise<{ found: number; pending: number }> => (await api.post(`${BASE}/duplicates/scan`)).data,
  detail: async (id: string): Promise<DupDetail> => (await api.get(`${BASE}/duplicates/${id}`)).data,
  merge: async (id: string, body: { survivorId: string; pick: Record<string, "survivor" | "other"> }) =>
    (await api.post(`${BASE}/duplicates/${id}/merge`, { survivorId: body.survivorId, pick: body.pick })).data,
  dismiss: async (id: string) => (await api.post(`${BASE}/duplicates/${id}/dismiss`)).data,

  links: async (params: Record<string, unknown>): Promise<Paged<LinkItem>> =>
    (await api.get(`${BASE}/links`, { params })).data,
  linkSummary: async (): Promise<LinkSummary> => (await api.get(`${BASE}/links/summary`)).data,
  linkScan: async (): Promise<{ found: number } & LinkSummary> => (await api.post(`${BASE}/links/scan`)).data,
  accept: async (id: string) => (await api.post(`${BASE}/links/${id}/accept`)).data,
  reject: async (id: string) => (await api.post(`${BASE}/links/${id}/reject`)).data,
  acceptBatch: async (body: { matchBy: "CPF" | "LEGACY_USER"; sourceType?: string }): Promise<{ accepted: number; skipped: number }> =>
    (await api.post(`${BASE}/links/accept-batch`, { matchBy: body.matchBy, sourceType: body.sourceType })).data,
  createFromPayers: async (): Promise<{ created: number; linked: number; errors: { name: string; message: string }[] }> =>
    (await api.post(`${BASE}/links/create-from-payers`, {})).data,
};
