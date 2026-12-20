import { api } from "@/lib/api";
import type {
  LedgerAccount,
  LedgerAttachment,
  LedgerCategoryNode,
  LedgerContact,
  LedgerCostCenter,
  LedgerEntriesPage,
  LedgerEntry,
  LedgerEntryDetail,
  LedgerLookups,
  LedgerRecurrence,
  LedgerSettings,
  LedgerStatement,
  Paged,
} from "./types";

const BASE = "/admin/tenants/me/ledger";

/** Parâmetros sem valor vazio (a API rejeita `?from=`). */
function clean(params: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

/** Cliente HTTP do livro-caixa. Corpos de escrita são montados campo a campo por quem chama. */
export const ledgerApi = {
  lookups: () => api.get<LedgerLookups>(`${BASE}/lookups`).then((r) => r.data),

  accounts: (includeArchived = false) =>
    api
      .get<{ items: LedgerAccount[]; totalCents: number }>(`${BASE}/accounts`, { params: clean({ includeArchived: includeArchived || undefined }) })
      .then((r) => r.data),
  createAccount: (body: Record<string, unknown>) => api.post<LedgerAccount>(`${BASE}/accounts`, body).then((r) => r.data),
  updateAccount: (id: string, body: Record<string, unknown>) => api.patch<LedgerAccount>(`${BASE}/accounts/${id}`, body).then((r) => r.data),
  archiveAccount: (id: string) => api.post<LedgerAccount>(`${BASE}/accounts/${id}/archive`).then((r) => r.data),
  restoreAccount: (id: string) => api.post<LedgerAccount>(`${BASE}/accounts/${id}/restore`).then((r) => r.data),
  statement: (id: string, params: { from?: string; to?: string }) =>
    api.get<LedgerStatement>(`${BASE}/accounts/${id}/statement`, { params: clean(params) }).then((r) => r.data),

  categories: (includeArchived = false) =>
    api
      .get<{ items: LedgerCategoryNode[] }>(`${BASE}/categories`, { params: clean({ includeArchived: includeArchived || undefined }) })
      .then((r) => r.data.items),
  applyDefaultTemplate: () =>
    api.post<{ created: number; tree: LedgerCategoryNode[] }>(`${BASE}/categories/apply-default-template`).then((r) => r.data),
  createCategory: (body: Record<string, unknown>) => api.post<LedgerCategoryNode>(`${BASE}/categories`, body).then((r) => r.data),
  updateCategory: (id: string, body: Record<string, unknown>) =>
    api.patch<LedgerCategoryNode>(`${BASE}/categories/${id}`, body).then((r) => r.data),
  archiveCategory: (id: string) => api.post(`${BASE}/categories/${id}/archive`).then((r) => r.data),
  restoreCategory: (id: string) => api.post(`${BASE}/categories/${id}/restore`).then((r) => r.data),

  costCenters: (includeArchived = false) =>
    api
      .get<{ items: LedgerCostCenter[] }>(`${BASE}/cost-centers`, { params: clean({ includeArchived: includeArchived || undefined }) })
      .then((r) => r.data.items),
  createCostCenter: (body: Record<string, unknown>) => api.post<LedgerCostCenter>(`${BASE}/cost-centers`, body).then((r) => r.data),
  updateCostCenter: (id: string, body: Record<string, unknown>) =>
    api.patch<LedgerCostCenter>(`${BASE}/cost-centers/${id}`, body).then((r) => r.data),
  archiveCostCenter: (id: string) => api.post(`${BASE}/cost-centers/${id}/archive`).then((r) => r.data),
  restoreCostCenter: (id: string) => api.post(`${BASE}/cost-centers/${id}/restore`).then((r) => r.data),

  contacts: (params: Record<string, unknown>) =>
    api.get<Paged<LedgerContact>>(`${BASE}/contacts`, { params: clean(params) }).then((r) => r.data),
  createContact: (body: Record<string, unknown>) => api.post<LedgerContact>(`${BASE}/contacts`, body).then((r) => r.data),
  updateContact: (id: string, body: Record<string, unknown>) => api.patch<LedgerContact>(`${BASE}/contacts/${id}`, body).then((r) => r.data),
  archiveContact: (id: string) => api.post(`${BASE}/contacts/${id}/archive`).then((r) => r.data),

  entries: (params: Record<string, unknown>) =>
    api.get<LedgerEntriesPage>(`${BASE}/entries`, { params: clean(params) }).then((r) => r.data),
  entry: (id: string) => api.get<LedgerEntryDetail>(`${BASE}/entries/${id}`).then((r) => r.data),
  createEntry: (body: Record<string, unknown>) =>
    api.post<{ entry: LedgerEntry; count: number }>(`${BASE}/entries`, body).then((r) => r.data),
  updateEntry: (id: string, body: Record<string, unknown>) => api.patch<LedgerEntry>(`${BASE}/entries/${id}`, body).then((r) => r.data),
  payEntry: (id: string, body: Record<string, unknown>) => api.post<LedgerEntry>(`${BASE}/entries/${id}/pay`, body).then((r) => r.data),
  unpayEntry: (id: string) => api.post<LedgerEntry>(`${BASE}/entries/${id}/unpay`).then((r) => r.data),
  cancelEntry: (id: string, reason: string) => api.post<LedgerEntry>(`${BASE}/entries/${id}/cancel`, { reason }).then((r) => r.data),
  bulkPay: (body: Record<string, unknown>) =>
    api.post<{ paid: number; failed: { id: string; message: string }[] }>(`${BASE}/entries/bulk-pay`, body).then((r) => r.data),
  transfer: (body: Record<string, unknown>) => api.post<LedgerEntry>(`${BASE}/transfers`, body).then((r) => r.data),

  uploadAttachment: (entryId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api
      .post<LedgerAttachment>(`${BASE}/entries/${entryId}/attachments`, form, { headers: { "Content-Type": "multipart/form-data" } })
      .then((r) => r.data);
  },
  removeAttachment: (entryId: string, attachmentId: string) => api.delete(`${BASE}/entries/${entryId}/attachments/${attachmentId}`),

  recurrences: () => api.get<{ items: LedgerRecurrence[] }>(`${BASE}/recurrences`).then((r) => r.data.items),
  updateRecurrence: (id: string, body: Record<string, unknown>) =>
    api.patch<LedgerRecurrence>(`${BASE}/recurrences/${id}`, body).then((r) => r.data),
  deactivateRecurrence: (id: string) => api.post<{ removed: number }>(`${BASE}/recurrences/${id}/deactivate`).then((r) => r.data),

  settings: () => api.get<LedgerSettings>(`${BASE}/settings`).then((r) => r.data),
  putSettings: (body: Record<string, unknown>) => api.put<LedgerSettings>(`${BASE}/settings`, body).then((r) => r.data),
};

/** Procura membros para vincular a um lançamento (ex.: dizimista). Vem do módulo Membros; sem ele devolve lista vazia. */
export async function lookupMembers(q: string): Promise<{ id: string; name: string }[]> {
  try {
    const { data } = await api.get<unknown>("/admin/tenants/me/members/lookup", { params: clean({ q }) });
    const list = Array.isArray(data) ? data : ((data as { items?: unknown[] })?.items ?? []);
    return list
      .map((m) => m as { id?: string; name?: string; fullName?: string })
      .filter((m): m is { id: string; name?: string; fullName?: string } => !!m.id)
      .map((m) => ({ id: m.id, name: m.name ?? m.fullName ?? "Sem nome" }));
  } catch {
    return [];
  }
}
