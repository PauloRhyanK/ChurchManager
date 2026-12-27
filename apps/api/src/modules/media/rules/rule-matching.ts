import type { MediaChannel, MediaTaskStatus } from '@prisma/client';
import { fmtDay } from '../../ledger/core/ledger-dates';
import type { RuleConditions, TriggerParams } from './rule-shape';

const DAY_MS = 86_400_000;
/** Regra de data recém-criada não avisa publicação mais antiga que isto. */
const PUBLISH_PAST_DAYS = 7;

export type MatchableTask = {
  pieceTypeId: string | null;
  channels: MediaChannel[];
  ministryId: string | null;
  urgent: boolean;
};
export type ColumnMove = { fromStatus: MediaTaskStatus | null; toStatus: MediaTaskStatus | null; createdAt: Date };

/** Todo filtro preenchido tem de bater; em canais, basta um em comum. */
export function matchesConditions(c: RuleConditions, task: MatchableTask): boolean {
  if (c.pieceTypeIds?.length && !(task.pieceTypeId && c.pieceTypeIds.includes(task.pieceTypeId))) return false;
  if (c.channels?.length && !c.channels.some((ch) => task.channels.includes(ch))) return false;
  if (c.ministryIds?.length && !(task.ministryId && c.ministryIds.includes(task.ministryId))) return false;
  return !c.urgentOnly || task.urgent;
}

export const isColumnMove = (e: Pick<ColumnMove, 'fromStatus' | 'toStatus'>) =>
  e.toStatus !== null && e.toStatus !== e.fromStatus;

/** Quando a demanda entrou na coluna em que está: a última mudança; sem nenhuma, a criação. */
export function enteredAt(task: { createdAt: Date }, moves: ColumnMove[]): Date {
  return moves.filter(isColumnMove).reduce((last, m) => (m.createdAt > last ? m.createdAt : last), task.createdAt);
}

export function isStale(entered: Date, days: number, now: Date): boolean {
  return now.getTime() - entered.getTime() >= days * DAY_MS;
}

/** `today` em `AAAA-MM-DD`, dia de Brasília. */
export function publishDue(publishDate: Date, daysBefore: number, today: string): boolean {
  const left = (publishDate.getTime() - Date.parse(`${today}T00:00:00.000Z`)) / DAY_MS;
  return left <= daysBefore && left >= -PUBLISH_PAST_DAYS;
}

export const eventKey = (eventId: string) => `event:${eventId}`;
export const staleKey = (taskId: string, entered: Date) => `stale:${taskId}:${entered.toISOString()}`;
export const publishKey = (taskId: string, publishDate: Date) => `publish:${taskId}:${fmtDay(publishDate)}`;

/** A chave da execução por tempo, se a demanda está no ponto da regra agora; senão, `null`. */
export function timeKey(
  rule: { trigger: string; params: TriggerParams },
  task: { id: string; status: MediaTaskStatus; enteredAt: Date; publishDate: Date | null; publishedAt: Date | null },
  now: { instant: Date; today: string },
): string | null {
  const { params } = rule;
  if (rule.trigger === 'TASK_STALE') {
    const due = task.status === params.status && isStale(task.enteredAt, params.days ?? Infinity, now.instant);
    return due ? staleKey(task.id, task.enteredAt) : null;
  }
  if (rule.trigger !== 'PUBLISH_DATE' || task.status !== 'APPROVED' || task.publishedAt || !task.publishDate) return null;
  return publishDue(task.publishDate, params.daysBefore ?? 0, now.today) ? publishKey(task.id, task.publishDate) : null;
}
