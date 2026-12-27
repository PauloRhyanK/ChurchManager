import { BadRequestException } from '@nestjs/common';
import { addDays, fmtDay, parseDay } from '../../ledger/core/ledger-dates';
import { brDayStart } from './br-time';

const DEFAULT_BACK_DAYS = 90;
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

export type Range = { gte: Date; lt: Date };
export type Period = { from: string; to: string; days: number };
export type ResolvedPeriod = {
  period: Period;
  previous: { from: string; to: string } | null;
  range: Range;
  previousRange: Range | null;
};

const shift = (day: string, days: number) => fmtDay(addDays(parseDay(day), days))!;
const rangeOf = (from: string, to: string): Range => ({ gte: brDayStart(from), lt: brDayStart(shift(to, 1)) });

/** Datas `AAAA-MM-DD` de Brasília, as duas incluídas. Sem elas, os últimos 90 dias até `today`. */
export function resolvePeriod(q: { from?: string; to?: string; compare?: boolean }, today: string): ResolvedPeriod {
  const to = q.to ?? today;
  const from = q.from ?? shift(to, -DEFAULT_BACK_DAYS);
  const days = (parseDay(to).getTime() - parseDay(from).getTime()) / DAY_MS + 1;
  if (days < 1) throw new BadRequestException('A data final vem antes da inicial.');
  if (days > MAX_DAYS) throw new BadRequestException(`Escolha um período de até ${MAX_DAYS} dias.`);
  const previous = q.compare ? { from: shift(from, -days), to: shift(from, -1) } : null;
  return {
    period: { from, to, days },
    previous,
    range: rangeOf(from, to),
    previousRange: previous && rangeOf(previous.from, previous.to),
  };
}

/** Meses do período, `AAAA-MM`, em ordem. */
export function monthsOf({ from, to }: { from: string; to: string }): string[] {
  const months: string[] = [];
  let [year, month] = from.split('-').map(Number);
  for (let key = from.slice(0, 7); key <= to.slice(0, 7); ) {
    months.push(key);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
    key = `${year}-${String(month).padStart(2, '0')}`;
  }
  return months;
}
