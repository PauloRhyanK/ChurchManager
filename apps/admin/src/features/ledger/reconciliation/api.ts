import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/ledger/reconciliation";

export type BankLineStatus = "PENDING" | "MATCHED" | "IGNORED";

export interface ReconEntry {
  id: string;
  description: string;
  kind: "INCOME" | "EXPENSE" | "TRANSFER";
  status: "OPEN" | "PAID" | "CANCELED";
  date: string;
  /** Com sinal, do ponto de vista da conta: entrada positiva, saída negativa. */
  signedCents: number;
  categoryName: string | null;
  contactName: string | null;
  reconciled: boolean;
}

export interface ReconLine {
  id: string;
  fitId: string;
  postedAt: string;
  amountCents: number;
  memo: string | null;
  status: BankLineStatus;
  matchedEntry: ReconEntry | null;
  suggestion: { entryId: string; score: number } | null;
}

export interface ReconWorkspace {
  account: { id: string; name: string };
  from: string;
  to: string;
  windowDays: number;
  lines: ReconLine[];
  entries: ReconEntry[];
  summary: {
    statementCents: number;
    systemCents: number;
    differenceCents: number;
    systemBalanceCents: number;
    pending: number;
    matched: number;
    ignored: number;
    unreconciledEntries: number;
  };
}

export interface ImportResult {
  importId: string | null;
  total: number;
  created: number;
  duplicates: number;
  periodStart: string | null;
  periodEnd: string | null;
  statementBalanceCents: number | null;
  statementBalanceDate: string | null;
}

export interface BankImport {
  id: string;
  accountId: string;
  accountName: string;
  fileName: string;
  periodStart: string | null;
  periodEnd: string | null;
  lineCount: number;
  importedByName: string | null;
  createdAt: string;
}

export const RECON_KEY = ["ledger", "reconciliation"] as const;

export const reconciliationApi = {
  workspace: (params: { accountId: string; from?: string; to?: string }) =>
    api
      .get<ReconWorkspace>(`${BASE}/workspace`, {
        params: Object.fromEntries(Object.entries(params).filter(([, v]) => v)),
      })
      .then((r) => r.data),
  imports: (accountId?: string) =>
    api.get<{ items: BankImport[] }>(`${BASE}/imports`, { params: accountId ? { accountId } : {} }).then((r) => r.data.items),
  importOfx: (accountId: string, file: File) => {
    const form = new FormData();
    form.append("accountId", accountId);
    form.append("file", file);
    return api.post<ImportResult>(`${BASE}/imports/ofx`, form, { headers: { "Content-Type": "multipart/form-data" } }).then((r) => r.data);
  },
  importCsv: (body: { accountId: string; fileName: string; lines: { postedAt: string; amountCents: number; memo: string | null }[] }) =>
    api.post<ImportResult>(`${BASE}/imports/csv`, body).then((r) => r.data),
  removeImport: (id: string) => api.delete(`${BASE}/imports/${id}`),
  match: (lineId: string, entryId: string) => api.post(`${BASE}/lines/${lineId}/match`, { entryId }).then((r) => r.data),
  acceptSuggestions: (matches: { lineId: string; entryId: string }[]) =>
    api
      .post<{ matched: number; failed: { lineId: string; message: string }[] }>(`${BASE}/lines/accept-suggestions`, {
        matches: matches.map((m) => ({ lineId: m.lineId, entryId: m.entryId })),
      })
      .then((r) => r.data),
  ignore: (lineId: string) => api.post(`${BASE}/lines/${lineId}/ignore`).then((r) => r.data),
  undo: (lineId: string) => api.post(`${BASE}/lines/${lineId}/undo`).then((r) => r.data),
  createEntry: (
    lineId: string,
    body: { categoryId: string; description: string; costCenterId?: string; contactId?: string; notes?: string },
  ) =>
    api
      .post(`${BASE}/lines/${lineId}/create-entry`, {
        categoryId: body.categoryId,
        description: body.description,
        ...(body.costCenterId ? { costCenterId: body.costCenterId } : {}),
        ...(body.contactId ? { contactId: body.contactId } : {}),
        ...(body.notes ? { notes: body.notes } : {}),
      })
      .then((r) => r.data),
};
