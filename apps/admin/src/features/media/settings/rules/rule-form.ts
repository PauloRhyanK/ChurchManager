import { z } from "zod";
import type { StatusMap } from "@/components/kit";
import type { MediaChannel, MediaTaskStatus } from "../../tasks/types";
import type { NotifyTarget, Rule, RuleAction, RuleBody, RuleOutcome, RuleTrigger, RuleUpdate } from "./types";

export const TRIGGER_LABELS: Record<RuleTrigger, string> = {
  TASK_CREATED: "Demanda criada",
  TASK_MOVED: "Demanda chegou a uma coluna",
  TASK_STALE: "Demanda parada",
  PUBLISH_DATE: "Data de publicação",
};
export const ACTION_LABELS: Record<RuleAction, string> = {
  ASSIGN: "Atribuir",
  ADD_CHECKLIST: "Acrescentar ao checklist",
  NOTIFY: "Avisar por e-mail",
};
export const TARGET_LABELS: Record<NotifyTarget, string> = {
  ASSIGNEE: "Responsável",
  COORDINATION: "Coordenação",
  TEAM: "Equipe inteira",
  REQUESTER: "Quem pediu",
};
export const RULE_OUTCOME: StatusMap<RuleOutcome> = {
  APPLIED: { label: "Aplicada", tone: "success" },
  SKIPPED: { label: "Não se aplicou", tone: "neutral" },
  FAILED: { label: "Falhou", tone: "danger" },
};

export const MOVED_STATUSES: MediaTaskStatus[] = ["TODO", "IN_PROGRESS", "IN_APPROVAL", "CHANGES_REQUESTED", "APPROVED", "PUBLISHED"];
export const STALE_STATUSES: MediaTaskStatus[] = ["TODO", "IN_PROGRESS", "CHANGES_REQUESTED", "APPROVED"];

export interface RuleFormValues {
  name: string;
  trigger: RuleTrigger;
  toStatus: MediaTaskStatus;
  staleStatus: MediaTaskStatus;
  days: number;
  daysBefore: number;
  pieceTypeIds: string[];
  channels: MediaChannel[];
  ministryIds: string[];
  urgentOnly: boolean;
  action: RuleAction;
  assignUserId: string;
  overwrite: boolean;
  /** Um por linha, como `notifyEmails`. */
  checklistItems: string;
  notifyTo: NotifyTarget[];
  notifyEmails: string;
  message: string;
}

export const EMPTY_FORM: RuleFormValues = {
  name: "",
  trigger: "TASK_CREATED",
  toStatus: "APPROVED",
  staleStatus: "IN_PROGRESS",
  days: 5,
  daysBefore: 0,
  pieceTypeIds: [],
  channels: [],
  ministryIds: [],
  urgentOnly: false,
  action: "ASSIGN",
  assignUserId: "",
  overwrite: false,
  checklistItems: "",
  notifyTo: [],
  notifyEmails: "",
  message: "",
};

/** Regra por tempo só avisa. */
export function actionsFor(trigger: RuleTrigger): RuleAction[] {
  return trigger === "TASK_STALE" || trigger === "PUBLISH_DATE" ? ["NOTIFY"] : ["ASSIGN", "ADD_CHECKLIST", "NOTIFY"];
}

/** Quem pediu só é avisado quando a peça fica pronta. */
export function targetsFor({ trigger, toStatus }: Pick<RuleFormValues, "trigger" | "toStatus">): NotifyTarget[] {
  const ready = trigger === "TASK_MOVED" && (toStatus === "APPROVED" || toStatus === "PUBLISHED");
  return ready ? ["ASSIGNEE", "COORDINATION", "TEAM", "REQUESTER"] : ["ASSIGNEE", "COORDINATION", "TEAM"];
}

const linesOf = (text: string) => [...new Set(text.split("\n").map((l) => l.trim()).filter(Boolean))];
const notifyToOf = (v: RuleFormValues) => v.notifyTo.filter((t) => targetsFor(v).includes(t));

/** Só o que vale para o gatilho e a ação escolhidos: a API recusa campo de fora. */
export function toRuleBody(v: RuleFormValues): RuleBody {
  const body: RuleBody = { name: v.name.trim(), trigger: v.trigger, action: v.action };
  if (v.trigger === "TASK_MOVED") body.toStatus = v.toStatus;
  if (v.trigger === "TASK_STALE") {
    body.staleStatus = v.staleStatus;
    body.days = v.days;
  }
  if (v.trigger === "PUBLISH_DATE") body.daysBefore = v.daysBefore;

  if (v.pieceTypeIds.length > 0) body.pieceTypeIds = v.pieceTypeIds;
  if (v.channels.length > 0) body.channels = v.channels;
  if (v.ministryIds.length > 0) body.ministryIds = v.ministryIds;
  if (v.urgentOnly) body.urgentOnly = true;

  if (v.action === "ASSIGN") {
    body.assignUserId = v.assignUserId;
    body.overwrite = v.overwrite;
  }
  if (v.action === "ADD_CHECKLIST") body.checklistItems = linesOf(v.checklistItems);
  if (v.action === "NOTIFY") {
    const to = notifyToOf(v);
    const emails = linesOf(v.notifyEmails);
    if (to.length > 0) body.notifyTo = to;
    if (emails.length > 0) body.notifyEmails = emails;
    if (v.message.trim()) body.message = v.message.trim();
  }
  return body;
}

/** Na edição, o opcional esvaziado vai como `null`; ausente, a API manteria o valor antigo. */
export function toRuleUpdate(v: RuleFormValues): RuleUpdate {
  return {
    pieceTypeIds: null,
    channels: null,
    ministryIds: null,
    urgentOnly: null,
    ...(v.action === "NOTIFY" ? { notifyTo: null, notifyEmails: null, message: null } : {}),
    ...toRuleBody(v),
  };
}

export function fromRule(rule: Rule): RuleFormValues {
  return {
    name: rule.name,
    trigger: rule.trigger,
    toStatus: rule.toStatus ?? EMPTY_FORM.toStatus,
    staleStatus: rule.staleStatus ?? EMPTY_FORM.staleStatus,
    days: rule.days ?? EMPTY_FORM.days,
    daysBefore: rule.daysBefore ?? EMPTY_FORM.daysBefore,
    pieceTypeIds: rule.pieceTypes.map((t) => t.id),
    channels: rule.channels,
    ministryIds: rule.ministries.map((m) => m.id),
    urgentOnly: rule.urgentOnly,
    action: rule.action,
    assignUserId: rule.assignUser?.id ?? "",
    overwrite: rule.overwrite,
    checklistItems: rule.checklistItems.join("\n"),
    notifyTo: rule.notifyTo,
    notifyEmails: rule.notifyEmails.join("\n"),
    message: rule.message ?? "",
  };
}

const between = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;

/** Os limites da API, conferidos antes de enviar, só nos campos à vista. */
export const ruleSchema = z.custom<RuleFormValues>().superRefine((v, ctx) => {
  const fail = (path: keyof RuleFormValues, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (!v.name.trim()) fail("name", "Dê um nome à regra.");
  if (v.name.trim().length > 120) fail("name", "O nome deve ter no máximo 120 caracteres.");
  if (v.trigger === "TASK_STALE" && !between(v.days, 2, 60)) fail("days", "Informe de 2 a 60 dias.");
  if (v.trigger === "PUBLISH_DATE" && !between(v.daysBefore, 0, 7)) fail("daysBefore", "Informe de 0 a 7 dias.");
  if (v.action === "ASSIGN" && !v.assignUserId) fail("assignUserId", "Escolha a pessoa que recebe a demanda.");
  if (v.action === "ADD_CHECKLIST") {
    const items = linesOf(v.checklistItems);
    if (items.length === 0) fail("checklistItems", "Escreva ao menos um item.");
    if (items.length > 10) fail("checklistItems", "Use no máximo 10 itens.");
    if (items.some((i) => i.length > 255)) fail("checklistItems", "Cada item deve ter no máximo 255 caracteres.");
  }
  if (v.action === "NOTIFY") {
    const emails = linesOf(v.notifyEmails);
    if (notifyToOf(v).length === 0 && emails.length === 0) fail("notifyTo", "Escolha quem recebe o aviso.");
    if (emails.length > 5) fail("notifyEmails", "Use no máximo 5 e-mails.");
    if (emails.some((e) => !z.string().email().safeParse(e).success)) fail("notifyEmails", "Confira os e-mails: um por linha.");
    if (v.message.trim().length > 500) fail("message", "A mensagem deve ter no máximo 500 caracteres.");
  }
});
