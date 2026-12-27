import type { Paged } from "@/components/kit";
import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/members/site-requests";

export type SiteRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELED";
export type VerifiedBy = "IN_PERSON" | "PHONE" | "DOCUMENT";
type Compare = "EQUAL" | "DIFFERENT" | "EMPTY";

export interface LinkRequestItem {
  id: string;
  status: SiteRequestStatus;
  /** Some quando o pedido é decidido. */
  declaredName: string | null;
  tooManyAttempts: boolean;
  automatic: boolean;
  member: { id: string; fullName: string } | null;
  verifiedBy: VerifiedBy | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface LinkCandidate {
  reasons: ("CPF" | "EMAIL" | "NAME_BIRTH" | "CHOSEN")[];
  member: {
    id: string;
    fullName: string;
    cpf: string | null;
    birthDate: string | null;
    email: string | null;
    phone: string | null;
    registrationNumber: number | null;
  };
  compare: { name: Compare; cpf: Compare; birthDate: Compare; email: Compare };
  /** Impedimentos: com qualquer um, a API recusa a aprovação. */
  blockers: { code: string; message: string }[];
  phoneCheckAllowed: boolean;
}

export interface LinkRequestDetail {
  id: string;
  status: SiteRequestStatus;
  createdAt: string;
  tooManyAttempts: boolean;
  declared: { fullName: string; cpf: string; birthDate: string; accountEmail: string } | null;
  candidates: LinkCandidate[];
}

export interface ChangeRequestItem {
  id: string;
  status: SiteRequestStatus;
  field: "fullName" | "socialName" | "email" | "birthDate" | "cpf";
  fieldLabel: string;
  member: { id: string; fullName: string };
  currentValue: string | null;
  requestedValue: string | null;
  message: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export const siteRequestsApi = {
  summary: async (): Promise<{ pendingLinks: number; pendingChanges: number }> => (await api.get(`${BASE}/summary`)).data,
  links: async (params: Record<string, unknown>): Promise<Paged<LinkRequestItem>> => (await api.get(`${BASE}/links`, { params })).data,
  link: async (id: string, memberId: string | null): Promise<LinkRequestDetail> =>
    (await api.get(`${BASE}/links/${id}`, { params: { memberId: memberId ?? undefined } })).data,
  approveLink: async (id: string, body: { memberId: string; verifiedBy: VerifiedBy; note: string | null }) =>
    (await api.post(`${BASE}/links/${id}/approve`, { memberId: body.memberId, verifiedBy: body.verifiedBy, note: body.note })).data,
  rejectLink: async (id: string, reason: string) => (await api.post(`${BASE}/links/${id}/reject`, { reason })).data,
  changes: async (params: Record<string, unknown>): Promise<Paged<ChangeRequestItem>> => (await api.get(`${BASE}/changes`, { params })).data,
  approveChange: async (id: string) => (await api.post(`${BASE}/changes/${id}/approve`)).data,
  rejectChange: async (id: string, message: string) => (await api.post(`${BASE}/changes/${id}/reject`, { message })).data,
};

export const siteRequestKeys = {
  all: ["members", "site-requests"] as const,
  summary: ["members", "site-requests", "summary"] as const,
  links: ["members", "site-requests", "links"] as const,
  link: (id: string, memberId: string | null) => ["members", "site-requests", "link", id, memberId] as const,
  changes: ["members", "site-requests", "changes"] as const,
};
