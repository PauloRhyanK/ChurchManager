import { api } from "@/lib/api";
import type { Paged } from "@/components/kit";
import type {
  ConsentPurpose,
  ConsentRecord,
  ConsentTerm,
  FieldDefinition,
  FieldType,
  LookupMember,
  MemberDetail,
  MemberListItem,
  MemberStats,
  MemberStatus,
  MemberTitle,
  RelationType,
  TimelineItem,
} from "./types";

export interface MemberOptions {
  branches: { id: string; name: string }[];
  ministries: { id: string; name: string }[];
  titles: { id: string; name: string }[];
}

const BASE = "/admin/tenants/me/members";

/** Corpo de escrita da ficha (campo a campo; `null` limpa, ausente não mexe). */
export type MemberBody = Partial<{
  fullName: string;
  socialName: string | null;
  cpf: string | null;
  rg: string | null;
  birthDate: string | null;
  sex: string | null;
  maritalStatus: string | null;
  weddingDate: string | null;
  email: string | null;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  zipCode: string | null;
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  branchId: string | null;
  titleId: string | null;
  conversionDate: string | null;
  waterBaptismDate: string | null;
  waterBaptismChurch: string | null;
  holySpiritBaptismDate: string | null;
  membershipDate: string | null;
  admissionType: string | null;
  originChurch: string | null;
  occupation: string | null;
  education: string | null;
  howFoundChurch: string | null;
  adminNotes: string | null;
  customFields: Record<string, string | number | boolean | null>;
}>;

export const membersApi = {
  list: async (params: Record<string, unknown>): Promise<Paged<MemberListItem>> =>
    (await api.get(BASE, { params })).data,
  stats: async (): Promise<MemberStats> => (await api.get(`${BASE}/stats`)).data,
  get: async (id: string): Promise<MemberDetail> => (await api.get(`${BASE}/${id}`)).data,
  create: async (body: MemberBody & { fullName: string; status?: MemberStatus }): Promise<MemberDetail> =>
    (await api.post(BASE, body)).data,
  update: async (id: string, body: MemberBody): Promise<MemberDetail> => (await api.patch(`${BASE}/${id}`, body)).data,
  changeStatus: async (id: string, body: { status: MemberStatus; reason?: string | null; date?: string | null }): Promise<MemberDetail> =>
    (await api.post(`${BASE}/${id}/status`, body)).data,
  archive: async (id: string) => (await api.post(`${BASE}/${id}/archive`)).data,
  restore: async (id: string) => (await api.post(`${BASE}/${id}/restore`)).data,
  setPhoto: async (id: string, file: Blob): Promise<{ photoUrl: string | null }> => {
    const form = new FormData();
    form.append("file", file, file instanceof File ? file.name : "foto.jpg");
    return (await api.post(`${BASE}/${id}/photo`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  removePhoto: async (id: string) => (await api.delete(`${BASE}/${id}/photo`)).data,

  addRelationship: async (id: string, body: { type: RelationType; relatedMemberId?: string | null; relatedName?: string | null }) =>
    (await api.post(`${BASE}/${id}/relationships`, body)).data,
  removeRelationship: async (id: string, relId: string) => (await api.delete(`${BASE}/${id}/relationships/${relId}`)).data,
  replaceMinistries: async (
    id: string,
    items: { ministryId: string; roleName: string | null; isLeader: boolean; joinedAt: string | null }[],
  ) => (await api.put(`${BASE}/${id}/ministries`, { items })).data,

  timeline: async (id: string, page: number, limit = 20): Promise<Paged<TimelineItem>> =>
    (await api.get(`${BASE}/${id}/timeline`, { params: { page, limit } })).data,
  addNote: async (id: string, body: { title: string; description?: string | null; date?: string | null }) =>
    (await api.post(`${BASE}/${id}/timeline`, body)).data,

  consents: async (id: string): Promise<{ items: ConsentRecord[] }> => (await api.get(`${BASE}/${id}/consents`)).data,
  grantConsent: async (id: string, body: { purpose: ConsentPurpose; method: string; grantedAt?: string | null }) =>
    (await api.post(`${BASE}/${id}/consents`, body)).data,
  revokeConsent: async (id: string, cid: string, reason: string | null) =>
    (await api.post(`${BASE}/${id}/consents/${cid}/revoke`, { reason })).data,

  setUserLink: async (id: string, adminUserId: string | null) => (await api.put(`${BASE}/${id}/user-link`, { adminUserId })).data,

  /** Corta o acesso da conta do site à ficha. */
  unlinkSiteAccount: async (id: string, reason: string) => (await api.delete(`${BASE}/${id}/site-account`, { data: { reason } })).data,

  options: async (): Promise<MemberOptions> => (await api.get(`${BASE}/settings/options`)).data,
  titles: async (): Promise<{ items: MemberTitle[] }> => (await api.get(`${BASE}/settings/titles`)).data,
  createTitle: async (body: { name: string }) => (await api.post(`${BASE}/settings/titles`, body)).data,
  updateTitle: async (id: string, body: { name?: string; active?: boolean }) => (await api.patch(`${BASE}/settings/titles/${id}`, body)).data,
  deleteTitle: async (id: string) => (await api.delete(`${BASE}/settings/titles/${id}`)).data,

  fields: async (): Promise<{ items: FieldDefinition[] }> => (await api.get(`${BASE}/settings/fields`)).data,
  createField: async (body: { label: string; type: FieldType; options?: string[]; required: boolean }) =>
    (await api.post(`${BASE}/settings/fields`, body)).data,
  updateField: async (id: string, body: { label?: string; options?: string[]; required?: boolean; active?: boolean }) =>
    (await api.patch(`${BASE}/settings/fields/${id}`, body)).data,
  deleteField: async (id: string) => (await api.delete(`${BASE}/settings/fields/${id}`)).data,

  terms: async (): Promise<{ items: ConsentTerm[] }> => (await api.get(`${BASE}/settings/consent-terms`)).data,
  putTerms: async (items: { purpose: ConsentPurpose; version: string; text: string }[]) =>
    (await api.put(`${BASE}/settings/consent-terms`, { items })).data,
};

/**
 * Seletor de pessoa para os outros módulos: `GET /admin/tenants/me/members/lookup?q=` (até 20)
 * ou `?ids=a,b` para resolver pessoas já escolhidas. Aceita VIEW em MEMBERS, FINANCIAL, SCHEDULES ou CELLS.
 */
export async function lookupMembers(params: { q?: string; ids?: string[] }): Promise<LookupMember[]> {
  const { data } = await api.get<{ items: LookupMember[] }>(`${BASE}/lookup`, {
    params: { q: params.q || undefined, ids: params.ids?.length ? params.ids.join(",") : undefined },
  });
  return data.items;
}
