/** Contrato de `GET /insights/*` (`apps/api/src/modules/media/insights`). Campo `previous*`: só com a comparação ligada. */
import type { MediaTaskStatus } from "../tasks/types";

export type InsightsParams = { from: string; to: string; compare: boolean };
type Range = { from: string; to: string };
interface Base {
  period: Range & { days: number };
  previous: Range | null;
}
/** Média e mediana `null` com menos de 3 casos. */
type DaysSummary = { n: number; avgDays: number | null; medianDays: number | null; previousAvgDays?: number | null };
type Rate = { n: number; count: number; rate: number | null };

export interface RequestsInsights extends Base {
  received: { value: number; publicForm: number; panel: number; previous?: number };
  byStatus: { accepted: number; rejected: number; canceled: number; inbox: number };
  urgent: { count: number; rate: number | null };
  triageTime: DaysSummary;
  byMinistry: { ministryId: string | null; name: string; received: number; accepted: number; urgent: number; pieces: number }[];
  byPieceType: { pieceTypeId: string; name: string; pieces: number }[];
  monthly: { month: string; received: number }[];
}

export interface TasksInsights extends Base {
  delivered: { value: number; previous?: number };
  leadTime: DaysSummary;
  productionTime: DaysSummary;
  onTime: Rate & { previousRate?: number | null };
  published: number;
  canceled: number;
  openNow: { total: number; late: number; approvedNotPublished: number };
  timeInColumn: { status: MediaTaskStatus; avgDays: number | null }[];
  byPieceType: { pieceTypeId: string | null; name: string; delivered: number; avgDays: number | null; onTimeRate: number | null; avgRounds: number | null }[];
  byAssignee: { userId: string; name: string; openNow: number; lateNow: number; delivered: number }[];
  monthly: { month: string; created: number; delivered: number }[];
}

export type ApproverType = "REQUESTER" | "COORDINATION" | "USER";

export interface ApprovalsInsights extends Base {
  rounds: { n: number; avg: number | null; median: number | null; one: number; two: number; threeOrMore: number; previousAvg?: number | null };
  firstTime: { count: number; rate: number | null };
  noApproval: number;
  versionsSent: { value: number; previous?: number };
  responseTime: DaysSummary;
  onTime: Rate;
  decisions: { approved: number; approvedWithNotes: number; changesRequested: number };
  onBehalf: number;
  byApproverType: ({ approverType: ApproverType } & DaysSummary)[];
}

export interface InsightsBlocks {
  requests: RequestsInsights;
  tasks: TasksInsights;
  approvals: ApprovalsInsights;
}
