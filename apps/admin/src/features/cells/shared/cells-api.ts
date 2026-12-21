import { api } from "@/lib/api";
import type { Paged } from "@/components/kit";
import type {
  CalendarItem,
  CellSettingsData,
  CellSettingsOptions,
  ConsolidationBoard,
  ConsolidationDetail,
  ConsolidationStatus,
  GoalsData,
  LedgerSync,
  MultiplyBody,
  PlanningEvent,
  PlanningEventBody,
  RecessItem,
  RoleKey,
  RolesData,
  SupervisionData,
  CellBody,
  CellDetail,
  CellOptions,
  CellSummary,
  Grid,
  LeaderRole,
  LessonItem,
  MeetingBody,
  MeetingDetail,
  MeetingForm,
  MeetingListItem,
  MineCell,
  NodeItem,
  NodeType,
  ParticipantItem,
} from "./types";

const BASE = "/admin/tenants/me/cells";

export const cellsApi = {
  list: async (params: Record<string, unknown>): Promise<Paged<CellSummary>> => (await api.get(BASE, { params })).data,
  mine: async (): Promise<{ linked: boolean; items: MineCell[] }> => (await api.get(`${BASE}/mine`)).data,
  get: async (id: string): Promise<CellDetail> => (await api.get(`${BASE}/${id}`)).data,
  create: async (body: CellBody & { name: string }): Promise<CellDetail> => (await api.post(BASE, body)).data,
  update: async (id: string, body: CellBody): Promise<CellDetail> => (await api.patch(`${BASE}/${id}`, body)).data,
  close: async (id: string, reason: string | null): Promise<CellDetail> =>
    (await api.post(`${BASE}/${id}/close`, { reason })).data,
  reopen: async (id: string): Promise<CellDetail> => (await api.post(`${BASE}/${id}/reopen`)).data,
  setLeaders: async (id: string, items: { memberId: string; role: LeaderRole }[]): Promise<CellDetail> =>
    (await api.put(`${BASE}/${id}/leaders`, { items })).data,

  participants: async (id: string): Promise<{ current: ParticipantItem[]; previous: ParticipantItem[] }> =>
    (await api.get(`${BASE}/${id}/participants`)).data,
  addParticipants: async (id: string, memberIds: string[]) =>
    (await api.post(`${BASE}/${id}/participants`, { memberIds })).data,
  leave: async (id: string, pid: string, reason: string | null) =>
    (await api.post(`${BASE}/${id}/participants/${pid}/leave`, { reason })).data,

  options: async (): Promise<CellOptions> => (await api.get(`${BASE}/options`)).data,
  nodeTypes: async (): Promise<{ items: NodeType[] }> => (await api.get(`${BASE}/node-types`)).data,
  createNodeType: async (name: string) => (await api.post(`${BASE}/node-types`, { name })).data,
  updateNodeType: async (id: string, body: { name?: string; active?: boolean }) =>
    (await api.patch(`${BASE}/node-types/${id}`, body)).data,
  deleteNodeType: async (id: string) => (await api.delete(`${BASE}/node-types/${id}`)).data,
  nodes: async (): Promise<{ items: NodeItem[] }> => (await api.get(`${BASE}/nodes`)).data,
  createNode: async (body: { typeId: string; parentId: string | null; name: string; leaderMemberIds: string[] }) =>
    (await api.post(`${BASE}/nodes`, body)).data,
  updateNode: async (
    id: string,
    body: Partial<{ typeId: string; parentId: string | null; name: string; active: boolean; leaderMemberIds: string[] }>,
  ) => (await api.patch(`${BASE}/nodes/${id}`, body)).data,
  deleteNode: async (id: string) => (await api.delete(`${BASE}/nodes/${id}`)).data,

  lessons: async (): Promise<{ items: LessonItem[] }> => (await api.get(`${BASE}/lessons`)).data,
  createLesson: async (body: { title: string; description: string | null; linkUrl: string | null; published: boolean }) =>
    (await api.post(`${BASE}/lessons`, body)).data,
  updateLesson: async (
    id: string,
    body: Partial<{ title: string; description: string | null; linkUrl: string | null; published: boolean }>,
  ) => (await api.patch(`${BASE}/lessons/${id}`, body)).data,
  deleteLesson: async (id: string) => (await api.delete(`${BASE}/lessons/${id}`)).data,
  uploadLessonFile: async (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (await api.post(`${BASE}/lessons/${id}/file`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  removeLessonFile: async (id: string) => (await api.delete(`${BASE}/lessons/${id}/file`)).data,

  meetingForm: async (id: string): Promise<MeetingForm> => (await api.get(`${BASE}/${id}/meeting-form`)).data,
  meetings: async (id: string, from?: string, to?: string): Promise<{ from: string; to: string; items: MeetingListItem[] }> =>
    (await api.get(`${BASE}/${id}/meetings`, { params: { from, to } })).data,
  meeting: async (id: string, mid: string): Promise<MeetingDetail> => (await api.get(`${BASE}/${id}/meetings/${mid}`)).data,
  createMeeting: async (id: string, body: MeetingBody): Promise<MeetingDetail & { ledger: LedgerSync }> =>
    (await api.post(`${BASE}/${id}/meetings`, body)).data,
  updateMeeting: async (id: string, mid: string, body: MeetingBody): Promise<MeetingDetail & { ledger: LedgerSync }> =>
    (await api.put(`${BASE}/${id}/meetings/${mid}`, body)).data,
  deleteMeeting: async (id: string, mid: string) => (await api.delete(`${BASE}/${id}/meetings/${mid}`)).data,
  uploadMeetingPhoto: async (id: string, mid: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (await api.post(`${BASE}/${id}/meetings/${mid}/photo`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  removeMeetingPhoto: async (id: string, mid: string) => (await api.delete(`${BASE}/${id}/meetings/${mid}/photo`)).data,
  grid: async (id: string, from: string, to: string): Promise<Grid> =>
    (await api.get(`${BASE}/${id}/grid`, { params: { from, to } })).data,

  // ----- planejamento -----
  calendar: async (id: string, from: string, to: string): Promise<{ from: string; to: string; items: CalendarItem[] }> =>
    (await api.get(`${BASE}/${id}/calendar`, { params: { from, to } })).data,
  generalCalendar: async (from: string, to: string, nodeId?: string): Promise<{ from: string; to: string; canManage: boolean; items: CalendarItem[] }> =>
    (await api.get(`${BASE}/calendar`, { params: { from, to, nodeId: nodeId || undefined } })).data,
  createEvent: async (id: string, body: PlanningEventBody): Promise<PlanningEvent> =>
    (await api.post(`${BASE}/${id}/planning-events`, body)).data,
  updateEvent: async (id: string, eid: string, body: PlanningEventBody): Promise<PlanningEvent> =>
    (await api.patch(`${BASE}/${id}/planning-events/${eid}`, body)).data,
  deleteEvent: async (id: string, eid: string) => (await api.delete(`${BASE}/${id}/planning-events/${eid}`)).data,
  eventsList: async (id: string, from: string, to: string): Promise<{ items: PlanningEvent[] }> =>
    (await api.get(`${BASE}/${id}/planning-events`, { params: { from, to } })).data,

  recesses: async (id: string | null): Promise<{ items: RecessItem[] }> =>
    (await api.get(id ? `${BASE}/${id}/recess` : `${BASE}/recess`)).data,
  createRecess: async (id: string | null, body: { startDate: string; endDate: string; reason: string | null }): Promise<RecessItem> =>
    (await api.post(id ? `${BASE}/${id}/recess` : `${BASE}/recess`, body)).data,
  deleteRecess: async (id: string | null, rid: string) => (await api.delete(id ? `${BASE}/${id}/recess/${rid}` : `${BASE}/recess/${rid}`)).data,

  roles: async (id: string): Promise<RolesData> => (await api.get(`${BASE}/${id}/roles`)).data,
  putRoles: async (id: string, items: { role: RoleKey; memberId: string | null }[], rotate: boolean): Promise<RolesData> =>
    (await api.put(`${BASE}/${id}/roles`, { items, rotate })).data,
  rotateRoles: async (id: string): Promise<RolesData> => (await api.post(`${BASE}/${id}/roles/rotate`)).data,

  goals: async (id: string): Promise<GoalsData> => (await api.get(`${BASE}/${id}/goals`)).data,
  putGoals: async (
    id: string,
    body: { multiplicationDate: string | null; goalParticipants: number | null; newHostMemberId: string | null; traineeMemberIds: string[] },
  ): Promise<GoalsData> => (await api.put(`${BASE}/${id}/goals`, body)).data,
  multiply: async (id: string, body: MultiplyBody): Promise<{ id: string; name: string; moved: number }> =>
    (await api.post(`${BASE}/${id}/multiply`, body)).data,

  // ----- consolidação -----
  consolidation: async (params: Record<string, unknown>): Promise<ConsolidationBoard> =>
    (await api.get(`${BASE}/consolidation`, { params })).data,
  consolidationItem: async (id: string): Promise<ConsolidationDetail> => (await api.get(`${BASE}/consolidation/${id}`)).data,
  createConsolidation: async (body: { memberId: string; cellId: string | null }): Promise<ConsolidationDetail> =>
    (await api.post(`${BASE}/consolidation`, body)).data,
  moveConsolidation: async (
    id: string,
    body: { status: ConsolidationStatus; consolidatorMemberId?: string | null; supervisorMemberId?: string | null; reason?: string | null },
  ): Promise<ConsolidationDetail> => (await api.post(`${BASE}/consolidation/${id}/move`, body)).data,
  addConsolidationNote: async (id: string, text: string): Promise<ConsolidationDetail> =>
    (await api.post(`${BASE}/consolidation/${id}/notes`, { text })).data,
  deleteConsolidation: async (id: string) => (await api.delete(`${BASE}/consolidation/${id}`)).data,

  // ----- supervisão e configurações -----
  supervision: async (params: Record<string, unknown>): Promise<SupervisionData> =>
    (await api.get(`${BASE}/supervision`, { params })).data,
  settings: async (): Promise<CellSettingsData> => (await api.get(`${BASE}/settings`)).data,
  settingsOptions: async (): Promise<CellSettingsOptions> => (await api.get(`${BASE}/settings/options`)).data,
  putSettings: async (body: CellSettingsData): Promise<CellSettingsData> => (await api.put(`${BASE}/settings`, body)).data,
};
