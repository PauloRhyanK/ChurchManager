import type { MediaTaskStatus } from '@prisma/client';
import { dueState, saoPauloDay } from '../tasks/task-due-state';

const IN_PRODUCTION: MediaTaskStatus[] = ['TODO', 'IN_PROGRESS', 'CHANGES_REQUESTED'];

/** Os números das demandas. "Atrasada" é a mesma conta do filtro `dueState=LATE` da lista. */
export function taskCounters(
  rows: { status: MediaTaskStatus; dueDate: Date | null }[],
  now: Date,
): { inProduction: number; waitingApproval: number; late: number } {
  const today = saoPauloDay(now);
  return {
    inProduction: rows.filter((t) => IN_PRODUCTION.includes(t.status)).length,
    waitingApproval: rows.filter((t) => t.status === 'IN_APPROVAL').length,
    late: rows.filter((t) => dueState(t.dueDate, t.status, today) === 'LATE').length,
  };
}
