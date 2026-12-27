/** Contrato das regras automáticas (`apps/api/src/modules/media/rules`). */
import type { MediaChannel, MediaTaskStatus } from "../../tasks/types";

export type RuleTrigger = "TASK_CREATED" | "TASK_MOVED" | "TASK_STALE" | "PUBLISH_DATE";
export type RuleAction = "ASSIGN" | "ADD_CHECKLIST" | "NOTIFY";
export type NotifyTarget = "ASSIGNEE" | "COORDINATION" | "TEAM" | "REQUESTER";
export type RuleOutcome = "APPLIED" | "SKIPPED" | "FAILED";

export interface Rule {
  id: string;
  name: string;
  trigger: RuleTrigger;
  toStatus: MediaTaskStatus | null;
  staleStatus: MediaTaskStatus | null;
  days: number | null;
  daysBefore: number | null;
  pieceTypes: { id: string; name: string; active: boolean }[];
  channels: MediaChannel[];
  ministries: { id: string; name: string }[];
  urgentOnly: boolean;
  action: RuleAction;
  assignUser: { id: string; name: string; inTeam: boolean } | null;
  overwrite: boolean;
  checklistItems: string[];
  notifyTo: NotifyTarget[];
  notifyEmails: string[];
  message: string | null;
  active: boolean;
  /** Só quando o sistema desligou a regra. */
  disabledReason: string | null;
  sortOrder: number;
  lastRunAt: string | null;
  runsLast30Days: number;
  createdAt: string;
}

/** Corpo de `POST /rules` e da prévia: só o que vale para o gatilho e a ação. */
export interface RuleBody {
  name: string;
  trigger: RuleTrigger;
  action: RuleAction;
  toStatus?: MediaTaskStatus;
  staleStatus?: MediaTaskStatus;
  days?: number;
  daysBefore?: number;
  pieceTypeIds?: string[];
  channels?: MediaChannel[];
  ministryIds?: string[];
  urgentOnly?: boolean;
  assignUserId?: string;
  overwrite?: boolean;
  checklistItems?: string[];
  notifyTo?: NotifyTarget[];
  notifyEmails?: string[];
  message?: string;
}

/** Corpo de `PATCH /rules/:id`: ausente não muda, `null` limpa. */
export type RuleUpdate = { [K in keyof RuleBody]?: RuleBody[K] | null } & { active?: boolean };

export type RulePreview = { matchingNow: number; sample: { id: string; number: number; title: string }[] };

export interface RuleRun {
  id: string;
  rule: { id: string; name: string };
  /** Demanda apagada: `number` e `title` nulos. */
  task: { id: string; number: number | null; title: string | null };
  outcome: RuleOutcome;
  detail: string | null;
  createdAt: string;
}
