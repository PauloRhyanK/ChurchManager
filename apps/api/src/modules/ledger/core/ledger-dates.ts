import { BadRequestException } from '@nestjs/common';

/** "YYYY-MM-DD" → Date em UTC à meia-noite (o formato das colunas `@db.Date`). */
export function parseDay(value: string): Date {
  const d = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Data inválida.');
  }
  return d;
}

export function fmtDay(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** Hoje no fuso de São Paulo, como Date UTC à meia-noite. */
export function todayDay(): Date {
  return parseDay(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

/** Soma meses mantendo o dia; em meses curtos usa o último dia (31/01 + 1 mês = 28/02). */
export function addMonths(d: Date, months: number): Date {
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target;
}

export function monthBounds(year: number, month: number): { from: Date; to: Date } {
  return {
    from: new Date(Date.UTC(year, month - 1, 1)),
    to: new Date(Date.UTC(year, month, 0)),
  };
}
