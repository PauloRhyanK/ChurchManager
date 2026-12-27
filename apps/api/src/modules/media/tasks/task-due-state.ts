import type { MediaTaskStatus, Prisma } from '@prisma/client';
import { addDays } from '../../ledger/core/ledger-dates';

export const DUE_STATES = ['NONE', 'ON_TIME', 'DUE_SOON', 'LATE'] as const;
export type DueState = (typeof DUE_STATES)[number];

/** Situações em que o prazo ainda conta. */
export const DUE_STATUSES: MediaTaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_APPROVAL', 'CHANGES_REQUESTED'];

/** "Vence em breve": faltam estes dias ou menos (vence hoje entra). */
export const DUE_SOON_DAYS = 2;

const TIME_ZONE = 'America/Sao_Paulo';

/** Hoje em Brasília, como `Date` UTC à meia-noite (o formato das colunas `@db.Date`). */
export function saoPauloDay(now: Date = new Date()): Date {
  return new Date(`${now.toLocaleDateString('en-CA', { timeZone: TIME_ZONE })}T00:00:00.000Z`);
}

export function dueState(dueDate: Date | null, status: MediaTaskStatus, today: Date): DueState {
  if (!dueDate || !DUE_STATUSES.includes(status)) return 'NONE';
  if (dueDate.getTime() < today.getTime()) return 'LATE';
  return dueDate.getTime() <= addDays(today, DUE_SOON_DAYS).getTime() ? 'DUE_SOON' : 'ON_TIME';
}

/** O mesmo cálculo como filtro. Usa a chave `status`: some por `AND` a um filtro de situação. */
export function dueStateWhere(state: DueState, today: Date): Prisma.MediaTaskWhereInput {
  const afterSoon = addDays(today, DUE_SOON_DAYS + 1);
  switch (state) {
    case 'NONE':
      return { OR: [{ dueDate: null }, { status: { in: ['APPROVED', 'PUBLISHED', 'CANCELED'] } }] };
    case 'LATE':
      return { status: { in: DUE_STATUSES }, dueDate: { lt: today } };
    case 'DUE_SOON':
      return { status: { in: DUE_STATUSES }, dueDate: { gte: today, lt: afterSoon } };
    case 'ON_TIME':
      return { status: { in: DUE_STATUSES }, dueDate: { gte: afterSoon } };
  }
}

/** Avisos por e-mail só das 8h (inclusive) às 20h (exclusive), em Brasília. */
export function inNotifyWindow(now: Date): boolean {
  const hour = Number(now.toLocaleString('en-US', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' }));
  return hour >= 8 && hour < 20;
}
