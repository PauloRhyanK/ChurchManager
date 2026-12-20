import { api } from "@/lib/api";
import type { Paged } from "@/components/kit";
import type {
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
  createMeeting: async (id: string, body: MeetingBody): Promise<MeetingDetail> =>
    (await api.post(`${BASE}/${id}/meetings`, body)).data,
  updateMeeting: async (id: string, mid: string, body: MeetingBody): Promise<MeetingDetail> =>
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
};
