/** Contrato de `GET /overview` (`apps/api/src/modules/media/insights/overview.service.ts`). */
import type { AlbumDisplayState } from "../photos/types";
import type { DueState, MediaTaskStatus, PersonRef } from "../tasks/types";

export interface OverviewTask {
  id: string;
  number: number;
  title: string;
  status: MediaTaskStatus;
  dueDate: string | null;
  dueState: DueState;
  urgent: boolean;
  assignee: PersonRef | null;
}

export interface OverviewApproval {
  taskId: string;
  deliverableId: string;
  number: number;
  title: string;
  version: number;
  dueAt: string | null;
  overdue: boolean;
}

export type AttentionKind = "JOBS_FAILED" | "RULES_DISABLED" | "ALBUMS_OVERDUE";

/** Bloco `null`: sem direito a ele ou, com o nome em `failed`, não carregou. */
export interface Overview {
  generatedAt: string;
  failed: string[];
  counters: { inbox: number | null; inboxNeedsInfo: number | null; inProduction: number; waitingApproval: number; late: number } | null;
  upcoming: OverviewTask[] | null;
  mine: { total: number; items: OverviewTask[] } | null;
  toApprove: { total: number; items: OverviewApproval[] } | null;
  photos: {
    albums: { id: string; title: string; date: string; displayState: AlbumDisplayState; photoCount: number }[] | null;
    month: null;
  } | null;
  uploads: { inReview: number } | null;
  attention: { kind: AttentionKind; count: number }[] | null;
}
