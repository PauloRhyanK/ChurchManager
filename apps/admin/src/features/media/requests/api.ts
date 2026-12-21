import type { Paged } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import type { AcceptBody } from "./accept-body";
import type {
  BriefingBody,
  BriefingConfig,
  MediaChannel,
  RequestDetail,
  RequestListItem,
  TaskListItem,
} from "./types";

const REQUESTS = `${MEDIA_BASE}/requests`;

/** Filtros de `GET /requests` (`ListRequestsQueryDto`). `status` é a lista separada por vírgula. */
export type RequestListParams = {
  page: number;
  limit: number;
  q?: string;
  status?: string;
  urgent?: string;
  ministryId?: string;
  dueFrom?: string;
  dueTo?: string;
};

/** Filtros de `GET /tasks` (`ListTasksQueryDto`). */
export type TaskListParams = {
  page: number;
  limit: number;
  q?: string;
  status?: string;
  requestId?: string;
};

export type RequestStats = Record<"RECEIVED" | "NEEDS_INFO" | "ACCEPTED" | "REJECTED" | "CANCELED", number> & {
  urgentOpen: number;
};

/** Corpo de `PATCH /requests/:id` (`UpdateRequestDto`): só estes campos, e só os que mudaram. */
export type UpdateRequestBody = Partial<{
  title: string;
  dueDate: string;
  campaignStartDate: string | null;
  ministryId: string | null;
  ministryOther: string | null;
  eventId: string | null;
  channels: MediaChannel[];
}>;

export const mediaRequestKeys = {
  all: ["media", "requests"] as const,
  list: ["media", "requests", "list"] as const,
  stats: ["media", "requests", "stats"] as const,
  form: ["media", "requests", "form"] as const,
  detail: (id: string) => ["media", "requests", "detail", id] as const,
  tasks: ["media", "tasks", "list"] as const,
};

export const mediaRequestsApi = {
  // Cada filtro é copiado por nome: a API recusa parâmetro que não conhece.
  list: async (p: RequestListParams): Promise<Paged<RequestListItem>> => {
    const params: Record<string, unknown> = { page: p.page, limit: p.limit };
    if (p.q) params.q = p.q;
    if (p.status) params.status = p.status;
    if (p.urgent) params.urgent = p.urgent;
    if (p.ministryId) params.ministryId = p.ministryId;
    if (p.dueFrom) params.dueFrom = p.dueFrom;
    if (p.dueTo) params.dueTo = p.dueTo;
    return (await api.get(REQUESTS, { params })).data;
  },
  stats: async (): Promise<RequestStats> => (await api.get(`${REQUESTS}/stats`)).data,
  form: async (): Promise<BriefingConfig> => (await api.get(`${REQUESTS}/form`)).data,
  get: async (id: string): Promise<RequestDetail> => (await api.get(`${REQUESTS}/${id}`)).data,
  create: async (body: BriefingBody): Promise<RequestDetail> => (await api.post(REQUESTS, body)).data,
  update: async (id: string, body: UpdateRequestBody): Promise<RequestDetail> =>
    (await api.patch(`${REQUESTS}/${id}`, body)).data,
  requestInfo: async (id: string, message: string): Promise<RequestDetail> =>
    (await api.post(`${REQUESTS}/${id}/request-info`, { message })).data,
  sendMessage: async (id: string, body: string): Promise<RequestDetail> =>
    (await api.post(`${REQUESTS}/${id}/messages`, { body })).data,
  accept: async (id: string, body: AcceptBody): Promise<RequestDetail> =>
    (await api.post(`${REQUESTS}/${id}/accept`, body)).data,
  reject: async (id: string, reason: string): Promise<RequestDetail> =>
    (await api.post(`${REQUESTS}/${id}/reject`, { reason })).data,
  tasks: async (p: TaskListParams): Promise<Paged<TaskListItem>> => {
    const params: Record<string, unknown> = { page: p.page, limit: p.limit };
    if (p.q) params.q = p.q;
    if (p.status) params.status = p.status;
    if (p.requestId) params.requestId = p.requestId;
    return (await api.get(`${MEDIA_BASE}/tasks`, { params })).data;
  },
};
