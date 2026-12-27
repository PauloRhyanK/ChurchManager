import type { MediaTask, MediaTaskStatus, Prisma } from '@prisma/client';
import { type ColumnMove, enteredAt } from './rule-matching';

export type CandidateTask = Pick<
  MediaTask,
  | 'id'
  | 'number'
  | 'title'
  | 'status'
  | 'assigneeId'
  | 'pieceTypeId'
  | 'channels'
  | 'ministryId'
  | 'urgent'
  | 'publishDate'
  | 'publishedAt'
> & { enteredAt: Date };

/** Demandas da igreja nestas colunas, com o momento em que cada uma entrou na coluna em que está. */
export async function loadCandidates(
  db: Prisma.TransactionClient,
  tenantId: string,
  statuses: MediaTaskStatus[],
): Promise<CandidateTask[]> {
  const tasks = await db.mediaTask.findMany({
    where: { tenantId, status: { in: statuses } },
    orderBy: { number: 'asc' },
    select: {
      id: true,
      number: true,
      title: true,
      status: true,
      assigneeId: true,
      pieceTypeId: true,
      channels: true,
      ministryId: true,
      urgent: true,
      publishDate: true,
      publishedAt: true,
      createdAt: true,
    },
  });
  if (tasks.length === 0) return [];
  const events = await db.mediaTaskEvent.findMany({
    where: { tenantId, taskId: { in: tasks.map((t) => t.id) }, toStatus: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: { taskId: true, fromStatus: true, toStatus: true, createdAt: true },
  });
  const movesOf = new Map<string, ColumnMove[]>();
  for (const e of events) movesOf.set(e.taskId, [...(movesOf.get(e.taskId) ?? []), e]);
  return tasks.map(({ createdAt, ...t }) => ({ ...t, enteredAt: enteredAt({ createdAt }, movesOf.get(t.id) ?? []) }));
}
