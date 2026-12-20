import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/ledger/bridge";

export interface BridgeStatus {
  configured: boolean;
  gatewayAccountId: string | null;
  gatewayAccountName: string | null;
  lastSyncAt: string | null;
  pendingCount: number;
  pendingCents: number;
  entriesCount: number;
  errors: { paymentId: string; message: string; at: string }[];
}

export interface BackfillResult {
  from: string;
  to: string;
  payments: number;
  created: number;
  unchanged: number;
  canceled: number;
  reversed: number;
  restored: number;
  skipped: number;
  error: number;
  warning: string | null;
}

export const asaasBridgeApi = {
  status: () => api.get<BridgeStatus>(`${BASE}/status`).then((r) => r.data),
  backfill: (from: string, to: string) =>
    api.post<BackfillResult>(`${BASE}/backfill`, null, { params: { from, to } }).then((r) => r.data),
};
