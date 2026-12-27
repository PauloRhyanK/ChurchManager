import type { Paged, PagedParams } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import type { MediaAsset } from "../types";
import type {
  ChecklistItem,
  CreateTaskBody,
  MediaTaskStatus,
  TaskActivityItem,
  TaskBoard,
  TaskCalendarItem,
  TaskCard,
  TaskDetail,
  UpdateTaskBody,
} from "./types";

const BASE = `${MEDIA_BASE}/tasks`;

/** Filtros das três visões; os nomes são os dos parâmetros da API e da URL da tela. */
export const TASK_FILTERS = ["assigneeId", "ministryId", "pieceTypeId", "urgent", "dueState"] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];
export const LIST_FILTERS = [...TASK_FILTERS, "status", "requestId", "includeCanceled"] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

export type BoardParams = { q?: string } & Partial<Record<TaskFilter, string>>;

export type MoveBody = { toStatus: MediaTaskStatus; afterTaskId: string | null; reason?: string };
export type PublishBody = { publishedAt: string; publishedUrl: string | null };

export const taskKeys = {
  /** Toda leitura de demanda: quadro, lista, calendário e cartão. */
  all: ["media", "tasks"] as const,
  board: ["media", "tasks", "board"] as const,
  list: ["media", "tasks", "list"] as const,
  calendar: ["media", "tasks", "calendar"] as const,
  detail: (id: string) => ["media", "tasks", "detail", id] as const,
  activity: (id: string) => ["media", "tasks", "activity", id] as const,
};

/** Copia cada parâmetro por nome: a API recusa o que não conhece. */
function pick<K extends string>(from: Partial<Record<K, unknown>>, names: readonly K[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of names) if (from[name]) out[name] = from[name];
  return out;
}

/** Uma função por rota, com o nome do método do controller. */
export const tasksApi = {
  board: async (p: BoardParams): Promise<TaskBoard> =>
    (await api.get(`${BASE}/board`, { params: pick(p, ["q", ...TASK_FILTERS]) })).data,
  list: async (p: PagedParams<ListFilter>): Promise<Paged<TaskCard>> =>
    (await api.get(BASE, { params: pick(p, ["page", "limit", "q", "sort", "order", ...LIST_FILTERS]) })).data,
  calendar: async (from: string, to: string): Promise<TaskCalendarItem[]> =>
    (await api.get(`${BASE}/calendar`, { params: { from, to } })).data,
  create: async (body: CreateTaskBody): Promise<TaskDetail> => (await api.post(BASE, body)).data,
  get: async (id: string): Promise<TaskDetail> => (await api.get(`${BASE}/${id}`)).data,
  update: async (id: string, body: UpdateTaskBody): Promise<TaskDetail> => (await api.patch(`${BASE}/${id}`, body)).data,
  move: async (id: string, body: MoveBody): Promise<TaskCard> => (await api.post(`${BASE}/${id}/move`, body)).data,
  publish: async (id: string, body: PublishBody): Promise<TaskCard> => (await api.post(`${BASE}/${id}/publish`, body)).data,
  cancel: async (id: string, reason: string): Promise<TaskCard> => (await api.post(`${BASE}/${id}/cancel`, { reason })).data,
  reopen: async (id: string): Promise<TaskCard> => (await api.post(`${BASE}/${id}/reopen`)).data,
  activity: async (id: string, page: number): Promise<Paged<TaskActivityItem>> =>
    (await api.get(`${BASE}/${id}/activity`, { params: { page, limit: 20 } })).data,
  // Checklist e materiais respondem a lista inteira, já na ordem da tela.
  addChecklistItem: async (id: string, text: string): Promise<ChecklistItem[]> =>
    (await api.post(`${BASE}/${id}/checklist`, { text })).data,
  updateChecklistItem: async (id: string, itemId: string, done: boolean): Promise<ChecklistItem[]> =>
    (await api.patch(`${BASE}/${id}/checklist/${itemId}`, { done })).data,
  removeChecklistItem: async (id: string, itemId: string): Promise<ChecklistItem[]> =>
    (await api.delete(`${BASE}/${id}/checklist/${itemId}`)).data,
  addAssets: async (id: string, assetIds: string[]): Promise<MediaAsset[]> =>
    (await api.post(`${BASE}/${id}/assets`, { assetIds })).data,
  removeAsset: async (id: string, assetId: string): Promise<MediaAsset[]> =>
    (await api.delete(`${BASE}/${id}/assets/${assetId}`)).data,
  addComment: async (id: string, body: string): Promise<TaskActivityItem> =>
    (await api.post(`${BASE}/${id}/comments`, { body })).data,
  removeComment: async (id: string, commentId: string): Promise<void> => {
    await api.delete(`${BASE}/${id}/comments/${commentId}`);
  },
};
