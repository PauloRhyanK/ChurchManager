/** Contrato do quadro de demandas (`apps/api/src/modules/media/tasks`). Dias em `AAAA-MM-DD`; horários em ISO. */
import type { MediaChannel, MediaTaskStatus } from "../requests/types";
import type { MediaAsset } from "../types";

export type { MediaChannel, MediaTaskStatus };

export type DueState = "NONE" | "ON_TIME" | "DUE_SOON" | "LATE";
export type PersonRef = { id: string; name: string };

export interface TaskCard {
  id: string;
  number: number;
  title: string;
  pieceTypeName: string | null;
  status: MediaTaskStatus;
  position: number;
  urgent: boolean;
  dueDate: string | null;
  dueState: DueState;
  assignee: PersonRef | null;
  /** Da versão mais nova; `approval` só enquanto há uma etapa aberta. */
  thumbUrl: string | null;
  checklist: { done: number; total: number };
  commentCount: number;
  approval: { version: number; stepOrder: number; stepCount: number; roundsAlert: boolean } | null;
  request: { id: string; number: number } | null;
  ministryId: string | null;
  canAct: boolean;
}

/** `total` passa do tamanho de `cards` em "Publicado", que traz só as 20 mais recentes. */
export type TaskBoardColumn = { status: MediaTaskStatus; total: number; cards: TaskCard[] };
export type TaskBoard = { columns: TaskBoardColumn[] };

export type TaskPermissions = { canAct: boolean; canEdit: boolean; canAdmin: boolean };

export type ChecklistItem = { id: string; text: string; done: boolean; sortOrder: number };

export interface TaskBriefing {
  requestId: string;
  number: number;
  requesterName: string;
  objective: string;
  audience: string | null;
  mandatoryText: string | null;
  referenceLinks: string[];
  campaignStartDate: string | null;
  answers: { label: string; value: unknown }[];
  itemNotes: string | null;
  attachments: MediaAsset[];
}

export type TaskDetail = Omit<TaskCard, "checklist"> & {
  description: string | null;
  channels: MediaChannel[];
  eventId: string | null;
  publishDate: string | null;
  publishedAt: string | null;
  publishedUrl: string | null;
  approvalRound: number;
  startedAt: string | null;
  approvedAt: string | null;
  canceledAt: string | null;
  cancelReason: string | null;
  createdBy: PersonRef | null;
  createdAt: string;
  briefing: TaskBriefing | null;
  checklist: ChecklistItem[];
  assets: MediaAsset[];
  deliverables: unknown[];
  permissions: TaskPermissions;
};

export type TaskCalendarItem = Pick<
  TaskCard,
  "id" | "number" | "title" | "status" | "dueDate" | "dueState" | "urgent" | "assignee"
> & { publishDate: string | null };

export interface TaskActivityItem {
  type: "COMMENT" | "EVENT";
  id: string;
  authorName: string;
  /** Só em `COMMENT`. */
  body?: string;
  /** Só em `EVENT`, como os três abaixo. */
  kind?: string;
  fromStatus?: MediaTaskStatus | null;
  toStatus?: MediaTaskStatus | null;
  meta?: Record<string, unknown> | null;
  createdAt: string;
  canDelete: boolean;
}

/** Corpo de `PATCH /tasks/:id`: ausente não muda, `null` limpa. */
export type UpdateTaskBody = Partial<{
  title: string;
  description: string | null;
  pieceTypeId: string | null;
  assigneeId: string | null;
  dueDate: string | null;
  publishDate: string | null;
  channels: MediaChannel[];
  ministryId: string | null;
  eventId: string | null;
  urgent: boolean;
}>;
export type CreateTaskBody = UpdateTaskBody & { title: string };
