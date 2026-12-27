import { UnprocessableEntityException } from '@nestjs/common';
import type { MediaChannel, MediaRule, MediaRuleAction, MediaRuleTrigger } from '@prisma/client';
import type { BoardColumn } from '../tasks/task-transitions';

export const MAX_RULES = 30;
export const SORT_STEP = 1000;

export const STALE_STATUSES = ['TODO', 'IN_PROGRESS', 'CHANGES_REQUESTED', 'APPROVED'] as const;
export type StaleStatus = (typeof STALE_STATUSES)[number];

export const NOTIFY_TARGETS = ['ASSIGNEE', 'COORDINATION', 'TEAM', 'REQUESTER'] as const;
export type NotifyTarget = (typeof NOTIFY_TARGETS)[number];

/** Ações de cada gatilho. Nenhuma muda a coluna: uma regra nunca dispara outra. */
export const VALID_ACTIONS: Record<MediaRuleTrigger, MediaRuleAction[]> = {
  TASK_CREATED: ['ASSIGN', 'ADD_CHECKLIST', 'NOTIFY'],
  TASK_MOVED: ['ASSIGN', 'ADD_CHECKLIST', 'NOTIFY'],
  TASK_STALE: ['NOTIFY'],
  PUBLISH_DATE: ['NOTIFY'],
};

/** Corpo plano da API; `null`, ausente e lista vazia valem o mesmo. */
export type RuleInput = {
  name: string;
  trigger: MediaRuleTrigger;
  action: MediaRuleAction;
  active?: boolean | null;
  toStatus?: BoardColumn | null;
  staleStatus?: StaleStatus | null;
  days?: number | null;
  daysBefore?: number | null;
  pieceTypeIds?: string[] | null;
  channels?: MediaChannel[] | null;
  ministryIds?: string[] | null;
  urgentOnly?: boolean | null;
  assignUserId?: string | null;
  overwrite?: boolean | null;
  checklistItems?: string[] | null;
  notifyTo?: NotifyTarget[] | null;
  notifyEmails?: string[] | null;
  message?: string | null;
};

export type TriggerParams = { toStatus?: BoardColumn; status?: StaleStatus; days?: number; daysBefore?: number };
export type RuleConditions = {
  pieceTypeIds?: string[];
  channels?: MediaChannel[];
  ministryIds?: string[];
  urgentOnly?: boolean;
};
export type AssignParams = { userId: string; overwrite: boolean };
export type ChecklistParams = { items: string[] };
export type NotifyParams = { to: NotifyTarget[]; emails?: string[]; message?: string };

/** Os três JSON do modelo e o que os acompanha. */
export type RuleShape = {
  name: string;
  trigger: MediaRuleTrigger;
  triggerParams: TriggerParams;
  conditions: RuleConditions;
  action: MediaRuleAction;
  actionParams: AssignParams | ChecklistParams | NotifyParams;
  active: boolean;
};

type Field = keyof RuleInput;

export const TRIGGER_FIELDS: Record<MediaRuleTrigger, Field[]> = {
  TASK_CREATED: [],
  TASK_MOVED: ['toStatus'],
  TASK_STALE: ['staleStatus', 'days'],
  PUBLISH_DATE: ['daysBefore'],
};
export const ACTION_FIELDS: Record<MediaRuleAction, Field[]> = {
  ASSIGN: ['assignUserId', 'overwrite'],
  ADD_CHECKLIST: ['checklistItems'],
  NOTIFY: ['notifyTo', 'notifyEmails', 'message'],
};

const refuse = (message: string) => new UnprocessableEntityException(message);
const filled = (v: unknown) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0);

function required<T>(value: T | null | undefined, message: string): T {
  if (!filled(value)) throw refuse(message);
  return value as T;
}

function triggerParamsOf(input: RuleInput): TriggerParams {
  switch (input.trigger) {
    case 'TASK_CREATED':
      return {};
    case 'TASK_MOVED':
      return { toStatus: required(input.toStatus, 'Escolha a coluna de chegada da demanda.') };
    case 'TASK_STALE':
      return {
        status: required(input.staleStatus, 'Escolha em que coluna a demanda está parada.'),
        days: required(input.days, 'Informe há quantos dias a demanda está parada.'),
      };
    case 'PUBLISH_DATE':
      return { daysBefore: required(input.daysBefore, 'Informe quantos dias antes da publicação avisar.') };
  }
}

function conditionsOf(input: RuleInput): RuleConditions {
  return {
    ...(filled(input.pieceTypeIds) ? { pieceTypeIds: [...input.pieceTypeIds!] } : {}),
    ...(filled(input.channels) ? { channels: [...input.channels!] } : {}),
    ...(filled(input.ministryIds) ? { ministryIds: [...input.ministryIds!] } : {}),
    ...(input.urgentOnly ? { urgentOnly: true } : {}),
  };
}

function actionParamsOf(input: RuleInput): RuleShape['actionParams'] {
  switch (input.action) {
    case 'ASSIGN':
      return {
        userId: required(input.assignUserId, 'Escolha a pessoa que recebe a demanda.'),
        overwrite: input.overwrite ?? false,
      };
    case 'ADD_CHECKLIST':
      return { items: [...required(input.checklistItems, 'Escreva ao menos um item do checklist.')] };
    case 'NOTIFY': {
      if (!filled(input.notifyTo) && !filled(input.notifyEmails)) throw refuse('Escolha quem recebe o aviso.');
      const requesterOk =
        input.trigger === 'TASK_MOVED' && (input.toStatus === 'APPROVED' || input.toStatus === 'PUBLISHED');
      if (input.notifyTo?.includes('REQUESTER') && !requesterOk) {
        throw refuse('Quem pediu só pode ser avisado quando a demanda chega a «Aprovado» ou «Publicado».');
      }
      return {
        to: [...(input.notifyTo ?? [])],
        ...(filled(input.notifyEmails) ? { emails: [...input.notifyEmails!] } : {}),
        ...(input.message?.trim() ? { message: input.message.trim() } : {}),
      };
    }
  }
}

/** Confere a combinação e junta o corpo plano nos JSON do modelo. O que não vale responde 422. */
export function toRuleShape(input: RuleInput): RuleShape {
  if (!VALID_ACTIONS[input.trigger].includes(input.action)) {
    throw refuse('Regra por tempo só envia aviso: não atribui nem mexe no checklist.');
  }
  const own = [...TRIGGER_FIELDS[input.trigger], ...ACTION_FIELDS[input.action]];
  const all = [...Object.values(TRIGGER_FIELDS), ...Object.values(ACTION_FIELDS)].flat();
  const stray = all.find((f) => !own.includes(f) && filled(input[f]));
  if (stray) throw refuse(`O campo ${stray} não vale para o gatilho e a ação escolhidos.`);
  return {
    name: input.name,
    trigger: input.trigger,
    triggerParams: triggerParamsOf(input),
    conditions: conditionsOf(input),
    action: input.action,
    actionParams: actionParamsOf(input),
    active: input.active ?? true,
  };
}

/** O caminho de volta: da linha gravada para o corpo plano. */
export function fromRuleShape(
  rule: Pick<MediaRule, 'name' | 'trigger' | 'triggerParams' | 'conditions' | 'action' | 'actionParams' | 'active'>,
): RuleInput {
  const trigger = (rule.triggerParams ?? {}) as TriggerParams;
  const conditions = (rule.conditions ?? {}) as RuleConditions;
  const action = (rule.actionParams ?? {}) as Partial<AssignParams & ChecklistParams & NotifyParams>;
  return {
    name: rule.name,
    trigger: rule.trigger,
    action: rule.action,
    active: rule.active,
    toStatus: trigger.toStatus,
    staleStatus: trigger.status,
    days: trigger.days,
    daysBefore: trigger.daysBefore,
    pieceTypeIds: conditions.pieceTypeIds,
    channels: conditions.channels,
    ministryIds: conditions.ministryIds,
    urgentOnly: conditions.urgentOnly,
    assignUserId: action.userId,
    overwrite: action.overwrite,
    checklistItems: action.items,
    notifyTo: action.to,
    notifyEmails: action.emails,
    message: action.message,
  };
}

/** Junta a edição ao que está gravado. Trocar o gatilho ou a ação larga os campos do antigo. */
export function mergeRule(current: RuleInput, patch: Partial<RuleInput>): RuleInput {
  const dropped: Field[] = [
    ...(patch.trigger && patch.trigger !== current.trigger ? TRIGGER_FIELDS[current.trigger] : []),
    ...(patch.action && patch.action !== current.action ? ACTION_FIELDS[current.action] : []),
  ];
  const base = Object.fromEntries(Object.entries(current).filter(([k]) => !dropped.includes(k as Field)));
  const sent = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return { ...base, ...sent } as RuleInput;
}
