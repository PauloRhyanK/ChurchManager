import type { MediaTaskStatus } from '@prisma/client';
import { fmtDay } from '../../ledger/core/ledger-dates';
import { isColumnMove } from '../rules/rule-matching';
import { brDay, brMonth } from './br-time';
import { byName, type DaysSummary, daysBetween, groupBy, rate, summarize, summarizeDays } from './stats';

export type DeliveredRow = {
  id: string;
  createdAt: Date;
  requestCreatedAt: Date | null;
  startedAt: Date | null;
  approvedAt: Date;
  dueDate: Date | null;
  approvalRound: number;
  pieceTypeId: string | null;
  assigneeId: string | null;
};
export type MoveRow = { taskId: string; fromStatus: MediaTaskStatus | null; toStatus: MediaTaskStatus | null; createdAt: Date };

const WORK_COLUMNS = ['TODO', 'IN_PROGRESS', 'IN_APPROVAL', 'CHANGES_REQUESTED'] as const;
type WorkColumn = (typeof WORK_COLUMNS)[number];

export type OnTime = { n: number; count: number; rate: number | null };
export type TasksBlockBody = {
  delivered: { value: number };
  leadTime: DaysSummary;
  productionTime: DaysSummary;
  onTime: OnTime;
  timeInColumn: { status: WorkColumn; avgDays: number | null }[];
  byPieceType: {
    pieceTypeId: string | null;
    name: string;
    delivered: number;
    avgDays: number | null;
    onTimeRate: number | null;
    avgRounds: number | null;
  }[];
  byAssignee: { userId: string; name: string; openNow: number; lateNow: number; delivered: number }[];
  monthly: { month: string; created: number; delivered: number }[];
};

/** Do pedido de origem (ou da criação, sem pedido) até a aprovação. */
export function leadDays(t: Pick<DeliveredRow, 'createdAt' | 'requestCreatedAt' | 'approvedAt'>): number {
  return daysBetween(t.requestCreatedAt ?? t.createdAt, t.approvedAt);
}

/** `null` quando a demanda não tinha prazo. O dia da aprovação é o de Brasília. */
export function deliveredOnTime(t: { approvedAt: Date; dueDate: Date | null }): boolean | null {
  return t.dueDate ? brDay(t.approvedAt) <= fmtDay(t.dueDate)! : null;
}

/** Dias em cada coluna até a aprovação, sem arredondar; passagens repetidas somam. */
export function timeInColumns(t: { createdAt: Date; approvedAt: Date }, moves: MoveRow[]): Record<WorkColumn, number> {
  const total: Record<WorkColumn, number> = { TODO: 0, IN_PROGRESS: 0, IN_APPROVAL: 0, CHANGES_REQUESTED: 0 };
  const ordered = moves.filter(isColumnMove).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let column: MediaTaskStatus = 'TODO';
  let since = t.createdAt;
  const add = (until: Date) => {
    const end = until < t.approvedAt ? until : t.approvedAt;
    if (column in total) total[column as WorkColumn] += daysBetween(since, end);
  };
  for (const move of ordered) {
    add(move.createdAt);
    column = move.toStatus!;
    since = move.createdAt;
  }
  add(t.approvedAt);
  return total;
}

export function onTimeOf(rows: DeliveredRow[]): OnTime {
  const answers = rows.map(deliveredOnTime).filter((v) => v !== null);
  const count = answers.filter(Boolean).length;
  return { n: answers.length, count, rate: rate(count, answers.length) };
}
export const leadTimeOf = (rows: DeliveredRow[]) => summarizeDays(rows.map(leadDays));
export const productionTimeOf = (rows: DeliveredRow[]) =>
  summarizeDays(rows.flatMap((t) => (t.startedAt ? [daysBetween(t.startedAt, t.approvedAt)] : [])));

/** Bloco Demandas: `delivered` são as aprovadas no período; `open`, as abertas agora; `createdAt`, as criadas no período. */
export function tasksBlock(input: {
  delivered: DeliveredRow[];
  moves: MoveRow[];
  pieceTypes: Map<string, string>;
  people: { id: string; name: string }[];
  open: { assigneeId: string | null; late: boolean }[];
  months: string[];
  createdAt: Date[];
}): TasksBlockBody {
  const { delivered, open } = input;
  const movesOf = groupBy(input.moves, (m) => m.taskId);
  const columns = delivered.map((t) => timeInColumns(t, movesOf.get(t.id) ?? []));
  const createdIn = groupBy(input.createdAt, brMonth);
  const deliveredIn = groupBy(delivered, (t) => brMonth(t.approvedAt));
  return {
    delivered: { value: delivered.length },
    leadTime: leadTimeOf(delivered),
    productionTime: productionTimeOf(delivered),
    onTime: onTimeOf(delivered),
    timeInColumn: WORK_COLUMNS.map((status) => ({ status, avgDays: summarize(columns.map((c) => c[status])).avg })),
    byPieceType: [...groupBy(delivered, (t) => t.pieceTypeId)]
      .map(([pieceTypeId, own]) => ({
        pieceTypeId,
        name: pieceTypeId ? (input.pieceTypes.get(pieceTypeId) ?? 'Tipo removido') : 'Sem tipo',
        delivered: own.length,
        avgDays: leadTimeOf(own).avgDays,
        onTimeRate: onTimeOf(own).rate,
        avgRounds: summarize(own.map((t) => t.approvalRound).filter((r) => r > 0)).avg,
      }))
      .sort((a, b) => b.delivered - a.delivered || byName(a, b)),
    // Ordem alfabética de propósito: a carga da equipe não é classificação.
    byAssignee: [...input.people].sort(byName).map(({ id, name }) => {
      const own = open.filter((t) => t.assigneeId === id);
      return {
        userId: id,
        name,
        openNow: own.length,
        lateNow: own.filter((t) => t.late).length,
        delivered: delivered.filter((t) => t.assigneeId === id).length,
      };
    }),
    monthly: input.months.map((month) => ({
      month,
      created: createdIn.get(month)?.length ?? 0,
      delivered: deliveredIn.get(month)?.length ?? 0,
    })),
  };
}
