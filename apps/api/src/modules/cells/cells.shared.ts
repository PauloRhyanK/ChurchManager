import { BadRequestException } from '@nestjs/common';

export const MODULE = 'cells';
export const MEETING_PHOTO_FOLDER = 'cells/meetings';
export const LESSON_FILE_FOLDER = 'cells/lessons';

export type Actor = { id: string };

export const DAY_MS = 86_400_000;

/** Data de hoje em São Paulo, `YYYY-MM-DD`. */
export function todayBr(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
}

/** Hora atual em São Paulo, `HH:mm`. */
export function timeBr(now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
}

export function toDay(value: string): Date {
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`Data inválida: ${value}`);
  }
  return d;
}

export function dayStr(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

export function addDays(value: string, days: number): string {
  return new Date(toDay(value).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function weekdayOf(value: string): number {
  return toDay(value).getUTCDay();
}

type CellTiming = {
  weekday: number | null;
  startsAt: string | null;
  endsAt: string | null;
  frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
  createdAt: Date;
};

const TOLERANCE_DAYS = { WEEKLY: 3, BIWEEKLY: 10, MONTHLY: 30 } as const;

/**
 * Última reunião prevista (data) e se o relatório está atrasado.
 * `recesses` = períodos (da célula e geral) `[start, end]` em `YYYY-MM-DD`.
 */
export function overdueInfo(
  cell: CellTiming,
  lastMeeting: string | null,
  recesses: Array<{ start: string; end: string }>,
  today = todayBr(),
  nowTime = timeBr(),
): { expectedDate: string | null; overdue: boolean } {
  if (cell.weekday === null || cell.weekday === undefined) return { expectedDate: null, overdue: false };
  const diff = (weekdayOf(today) - cell.weekday + 7) % 7;
  let expected = addDays(today, -diff);
  const end = cell.endsAt ?? cell.startsAt ?? '23:59';
  if (diff === 0 && nowTime < end) expected = addDays(expected, -7);
  if (expected < (dayStr(cell.createdAt) ?? expected)) return { expectedDate: expected, overdue: false };
  const inRecess = recesses.some((r) => r.start <= expected && expected <= r.end);
  const covered = lastMeeting !== null && lastMeeting >= addDays(expected, -TOLERANCE_DAYS[cell.frequency]);
  return { expectedDate: expected, overdue: !inRecess && !covered && expected < today };
}

export const WEEKDAY_LABEL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
