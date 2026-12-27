import { api } from "@/lib/api";
import type {
  AssignResult,
  Candidate,
  EventSources,
  GridData,
  MineResponse,
  MinistryItem,
  NotifyResult,
  Paged,
  ScaleEventItem,
  SettingsOverview,
  VolunteerDetail,
  VolunteerListItem,
} from "./types";

const BASE = "/admin/tenants/me/schedules";
const clean = (p: Record<string, unknown> = {}) =>
  Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** Cliente HTTP de Escalas. Corpos de escrita são montados campo a campo por quem chama. */
export const schedulesApi = {
  ministries: () => api.get<{ items: MinistryItem[] }>(`${BASE}/ministries`).then((r) => r.data.items),
  createArea: (body: { ministryId: string; name: string }) => api.post(`${BASE}/areas`, body).then((r) => r.data),
  updateArea: (id: string, body: { name: string }) => api.put(`${BASE}/areas/${id}`, body).then((r) => r.data),
  deleteArea: (id: string) => api.delete(`${BASE}/areas/${id}`).then((r) => r.data),
  createRole: (body: Record<string, unknown>) => api.post(`${BASE}/roles`, body).then((r) => r.data),
  updateRole: (id: string, body: Record<string, unknown>) => api.put(`${BASE}/roles/${id}`, body).then((r) => r.data),
  deleteRole: (id: string) => api.delete<{ deactivated: boolean }>(`${BASE}/roles/${id}`).then((r) => r.data),

  volunteers: (params: Record<string, unknown>) =>
    api.get<Paged<VolunteerListItem>>(`${BASE}/volunteers`, { params: clean(params) }).then((r) => r.data),
  volunteer: (memberId: string) => api.get<VolunteerDetail>(`${BASE}/volunteers/${memberId}`).then((r) => r.data),
  saveVolunteer: (memberId: string, body: Record<string, unknown>) =>
    api.put<VolunteerDetail>(`${BASE}/volunteers/${memberId}`, body).then((r) => r.data),
  removeVolunteer: (memberId: string) => api.delete(`${BASE}/volunteers/${memberId}`).then((r) => r.data),
  addBlock: (memberId: string, body: { from: string; to: string; reason: string | null }) =>
    api.post(`${BASE}/volunteers/${memberId}/blocks`, body).then((r) => r.data),
  removeBlock: (memberId: string, blockId: string) => api.delete(`${BASE}/volunteers/${memberId}/blocks/${blockId}`).then((r) => r.data),

  events: (params: Record<string, unknown>) =>
    api.get<Paged<ScaleEventItem>>(`${BASE}/events`, { params: clean(params) }).then((r) => r.data),
  calendar: (params: Record<string, unknown>) =>
    api.get<{ items: { date: string; count: number }[] }>(`${BASE}/events/calendar`, { params: clean(params) }).then((r) => r.data.items),
  sources: () => api.get<EventSources>(`${BASE}/events/sources`).then((r) => r.data),
  event: (id: string) => api.get<ScaleEventItem>(`${BASE}/events/${id}`).then((r) => r.data),
  createEvent: (body: Record<string, unknown>) =>
    api.post<{ id: string; count: number; omittedRoles: number }>(`${BASE}/events`, body).then((r) => r.data),
  updateEvent: (id: string, body: Record<string, unknown>, scope: "this" | "series") =>
    api.put<ScaleEventItem>(`${BASE}/events/${id}`, body, { params: { scope } }).then((r) => r.data),
  deleteEvent: (id: string, scope: "this" | "series") =>
    api.delete<{ removed: number }>(`${BASE}/events/${id}`, { params: { scope } }).then((r) => r.data),
  setEventMinistries: (id: string, ministryIds: string[], scope: "this" | "series") =>
    api.put<ScaleEventItem>(`${BASE}/events/${id}/ministries`, { ministryIds }, { params: { scope } }).then((r) => r.data),
  saveSlots: (id: string, ministryId: string, items: { roleId: string; minVolunteers: number; maxVolunteers: number }[], scope: "this" | "series") =>
    api.put<ScaleEventItem>(`${BASE}/events/${id}/ministries/${ministryId}/slots`, { items }, { params: { scope } }).then((r) => r.data),

  grid: (ministryId: string, eventIds: string[]) =>
    api.get<GridData>(`${BASE}/grid`, { params: { ministryId, eventIds: eventIds.join(",") } }).then((r) => r.data),
  candidates: (slotId: string, q: string) =>
    api
      .get<{ available: Candidate[]; others: Candidate[] }>(`${BASE}/slots/${slotId}/candidates`, { params: clean({ q }) })
      .then((r) => r.data),
  assign: (body: { slotId: string; memberId: string; confirm?: boolean; addRole?: boolean }) =>
    api.post<AssignResult>(`${BASE}/volunteerings`, body).then((r) => r.data),
  removeVolunteering: (id: string, notify: boolean) =>
    api.delete(`${BASE}/volunteerings/${id}`, { params: notify ? { notify: true } : undefined }).then((r) => r.data),
  notify: (ministryId: string, eventIds: string[]) => api.post<NotifyResult>(`${BASE}/notify`, { ministryId, eventIds }).then((r) => r.data),
  clear: (ministryId: string, eventIds: string[]) => api.post<{ removed: number }>(`${BASE}/clear`, { ministryId, eventIds }).then((r) => r.data),

  mine: () => api.get<MineResponse>(`${BASE}/mine`).then((r) => r.data),
  confirm: (id: string) => api.post(`${BASE}/mine/volunteerings/${id}/confirm`).then((r) => r.data),
  decline: (id: string, reason: string | null) => api.post(`${BASE}/mine/volunteerings/${id}/decline`, { reason }).then((r) => r.data),
  addMyBlock: (body: { from: string; to: string; reason: string | null }) => api.post(`${BASE}/mine/blocks`, body).then((r) => r.data),
  removeMyBlock: (id: string) => api.delete(`${BASE}/mine/blocks/${id}`).then((r) => r.data),
  saveMyAvailability: (items: { weekday: number; period: string }[]) => api.put(`${BASE}/mine/availability`, { items }).then((r) => r.data),

  settings: () => api.get<SettingsOverview>(`${BASE}/settings`).then((r) => r.data),
  saveSettings: (body: Record<string, unknown>) => api.put(`${BASE}/settings/church`, body).then((r) => r.data),
  saveMinistrySettings: (ministryId: string, body: Record<string, unknown>) =>
    api.put(`${BASE}/settings/ministries/${ministryId}`, body).then((r) => r.data),
};
