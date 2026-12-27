import axios from "axios";
import { api } from "@/lib/api";
import type {
  AutoPlan,
  CheckinEvent,
  CheckinRow,
  HealthData,
  HistoryItem,
  MinistryReportRow,
  MySwapItem,
  PublicConfirm,
  SwapCandidate,
  SwapItem,
  TeamApplyResult,
  TeamItem,
  VolunteerReportRow,
} from "./ops-types";

const BASE = "/admin/tenants/me/schedules";
const clean = (p: Record<string, unknown> = {}) =>
  Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** Cliente HTTP da Onda 3 de Escalas. Corpos de escrita são montados campo a campo por quem chama. */
export const opsApi = {
  autoPreview: (body: { ministryId: string; eventIds: string[]; fillToMax: boolean }) =>
    api.post<AutoPlan>(`${BASE}/auto/preview`, body).then((r) => r.data),
  autoApply: (body: { ministryId: string; eventIds: string[]; fillToMax: boolean; pairs: { slotId: string; memberId: string }[] }) =>
    api.post<{ created: number; skipped: number }>(`${BASE}/auto/apply`, body).then((r) => r.data),

  health: (params: Record<string, unknown>) => api.get<HealthData>(`${BASE}/health`, { params: clean(params) }).then((r) => r.data),

  teams: (ministryId?: string) => api.get<{ items: TeamItem[] }>(`${BASE}/teams`, { params: clean({ ministryId }) }).then((r) => r.data.items),
  createTeam: (body: { ministryId: string; name: string; description: string | null; members: { memberId: string; roleId: string | null }[] }) =>
    api.post(`${BASE}/teams`, body).then((r) => r.data),
  updateTeam: (id: string, body: { ministryId: string; name: string; description: string | null; members: { memberId: string; roleId: string | null }[] }) =>
    api.put(`${BASE}/teams/${id}`, body).then((r) => r.data),
  deleteTeam: (id: string) => api.delete(`${BASE}/teams/${id}`).then((r) => r.data),
  applyTeam: (id: string, eventId: string) => api.post<TeamApplyResult>(`${BASE}/teams/${id}/apply`, { eventId }).then((r) => r.data),

  swaps: (view: string, ministryId?: string) =>
    api.get<{ items: SwapItem[] }>(`${BASE}/swaps`, { params: clean({ view, ministryId }) }).then((r) => r.data.items),
  swapLeaderCandidates: (id: string) => api.get<{ items: SwapCandidate[] }>(`${BASE}/swaps/${id}/candidates`).then((r) => r.data.items),
  approveSwap: (id: string) => api.post(`${BASE}/swaps/${id}/approve`, {}).then((r) => r.data),
  declineSwap: (id: string) => api.post(`${BASE}/swaps/${id}/decline`, {}).then((r) => r.data),
  assignSwap: (id: string, memberId: string) => api.post(`${BASE}/swaps/${id}/assign`, { memberId }).then((r) => r.data),

  mySwaps: () => api.get<{ items: MySwapItem[] }>(`${BASE}/mine/swaps`).then((r) => r.data.items),
  mySwapCandidates: (volunteeringId: string) =>
    api.get<{ items: SwapCandidate[] }>(`${BASE}/mine/volunteerings/${volunteeringId}/swap-candidates`).then((r) => r.data.items),
  requestSwap: (volunteeringId: string, body: { suggestedMemberId: string | null; reason: string | null }) =>
    api.post(`${BASE}/mine/volunteerings/${volunteeringId}/swap`, body).then((r) => r.data),
  acceptSwap: (id: string) => api.post<{ ok: boolean; status: "DONE" | "WAITING_APPROVAL" }>(`${BASE}/mine/swaps/${id}/accept`, {}).then((r) => r.data),
  cancelSwap: (id: string) => api.post(`${BASE}/mine/swaps/${id}/cancel`, {}).then((r) => r.data),

  checkinEvents: (date?: string) =>
    api.get<{ date: string; items: CheckinEvent[] }>(`${BASE}/checkin/events`, { params: clean({ date }) }).then((r) => r.data),
  checkinList: (eventId: string) =>
    api.get<{ event: { id: string; name: string; date: string; time: string }; items: CheckinRow[] }>(`${BASE}/checkin`, { params: { eventId } }).then((r) => r.data),
  checkinMark: (id: string, action: "in" | "out" | "undo") => api.post(`${BASE}/checkin/${id}`, { action }).then((r) => r.data),
  /** `face` só quando o rosto foi mesmo reconhecido: a API registra o uso uma única vez. */
  checkinByMember: (eventId: string, memberId: string, face?: { score: number; confirmed: boolean }) =>
    api
      .post<{ ok: true; count: number; alreadyPresent: boolean }>(
        `${BASE}/checkin/by-member`,
        face ? { eventId, memberId, score: face.score, confirmed: face.confirmed } : { eventId, memberId },
      )
      .then((r) => r.data),

  reportVolunteers: (params: { from: string; to: string; ministryId?: string }) =>
    api.get<{ items: VolunteerReportRow[] }>(`${BASE}/reports/volunteers`, { params: clean(params) }).then((r) => r.data.items),
  reportMinistries: (params: { from: string; to: string; ministryId?: string }) =>
    api.get<{ items: MinistryReportRow[] }>(`${BASE}/reports/ministries`, { params: clean(params) }).then((r) => r.data.items),
  eventHistory: (eventId: string) => api.get<{ items: HistoryItem[] }>(`${BASE}/events/${eventId}/history`).then((r) => r.data.items),
};

/** Link público (sem login): usa o mesmo endereço da API, sem enviar credencial. */
const publicBase = (api.defaults.baseURL ?? "").replace(/\/$/, "");
export const publicScaleApi = {
  view: (token: string) => axios.get<PublicConfirm>(`${publicBase}/public/schedules/confirm/${encodeURIComponent(token)}`).then((r) => r.data),
  respond: (token: string, body: { action: "CONFIRM" | "DECLINE"; reason: string | null }) =>
    axios.post<PublicConfirm>(`${publicBase}/public/schedules/confirm/${encodeURIComponent(token)}`, body).then((r) => r.data),
};
