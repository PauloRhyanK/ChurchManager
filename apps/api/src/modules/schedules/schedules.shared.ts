import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, ScalePeriod, ScalePeriodicity, ScaleVolunteeringStatus } from '@prisma/client';

/** Fuso das igrejas (Brasil, sem horário de verão desde 2019). Datas de evento são guardadas em UTC. */
export const SCALE_TZ = 'America/Sao_Paulo';
const TZ_OFFSET = '-03:00';
/** Duração assumida quando o evento não tem hora de término (para conflitos de horário). */
export const DEFAULT_EVENT_HOURS = 2;
export const MAX_OCCURRENCES = 54;

export const PERIODS: ScalePeriod[] = [ScalePeriod.MORNING, ScalePeriod.AFTERNOON, ScalePeriod.EVENING];

/** Junta data `YYYY-MM-DD` e hora `HH:MM` locais num instante. */
export function localToDate(date: string, time: string): Date {
  const d = new Date(`${date}T${time}:00${TZ_OFFSET}`);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Data ou hora inválida.');
  return d;
}

export function startOfLocalDay(date: string): Date {
  return localToDate(date, '00:00');
}

export function endOfLocalDay(date: string): Date {
  return new Date(localToDate(date, '00:00').getTime() + 24 * 3600 * 1000 - 1000);
}

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: SCALE_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function localParts(d: Date): { date: string; time: string; hour: number; weekday: number } {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return { date, time: `${p.hour}:${p.minute}`, hour: Number(p.hour), weekday };
}

export function periodOfHour(hour: number): ScalePeriod {
  if (hour < 12) return ScalePeriod.MORNING;
  if (hour < 18) return ScalePeriod.AFTERNOON;
  return ScalePeriod.EVENING;
}

export function eventEnd(startsAt: Date, endsAt: Date | null): Date {
  return endsAt ?? new Date(startsAt.getTime() + DEFAULT_EVENT_HOURS * 3600 * 1000);
}

/** Próxima data (local) da recorrência a partir de `date` (`YYYY-MM-DD`). */
export function addPeriod(date: string, periodicity: ScalePeriodicity, step: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  const days: Partial<Record<ScalePeriodicity, number>> = {
    DAILY: 1,
    WEEKLY: 7,
    BIWEEKLY: 14,
    TRIWEEKLY: 21,
    EVERY_28_DAYS: 28,
    EVERY_35_DAYS: 35,
    EVERY_42_DAYS: 42,
    EVERY_49_DAYS: 49,
  };
  const n = days[periodicity];
  if (n) {
    base.setUTCDate(base.getUTCDate() + n * step);
  } else {
    const months = periodicity === ScalePeriodicity.QUARTERLY ? 3 : 1;
    const target = new Date(Date.UTC(y, m - 1 + months * step, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, lastDay));
    return target.toISOString().slice(0, 10);
  }
  return base.toISOString().slice(0, 10);
}

/** Datas das ocorrências (inclui a primeira), até `until`, no máximo 54. */
export function occurrenceDates(first: string, periodicity: ScalePeriodicity, until: string): string[] {
  if (until < first) throw new BadRequestException('A data final da recorrência não pode ser anterior à do evento.');
  const out = [first];
  for (let i = 1; i < 400; i++) {
    const next = addPeriod(first, periodicity, i);
    if (next > until) break;
    out.push(next);
    if (out.length > MAX_OCCURRENCES) {
      throw new BadRequestException(`A recorrência gera mais de ${MAX_OCCURRENCES} eventos. Antecipe a data final.`);
    }
  }
  return out;
}

export function notFound(what: string): never {
  throw new NotFoundException(`${what} não encontrado(a).`);
}

export type ScaleDb = Prisma.TransactionClient;

export function memberDisplayName(m: { fullName: string; socialName?: string | null }): string {
  return m.socialName?.trim() || m.fullName;
}

export const WARNING_LABELS: Record<string, string> = {
  NO_ROLE: 'não tem essa função cadastrada',
  PENDING_ROLE: 'a função ainda não foi validada',
  BLOCKED: 'marcou essa data como indisponível',
  UNAVAILABLE: 'não está disponível nesse dia e período',
  CONFLICT: 'já está escalado em outro evento no mesmo horário',
};

/** Segunda-feira (data local `YYYY-MM-DD`) da semana da data informada. */
export function weekStartOf(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

export const REASON_LABELS: Record<string, string> = {
  NO_POOL: 'ninguém cadastrado neste ministério',
  NO_ROLE: 'sem a função',
  PENDING_ROLE: 'função ainda não validada',
  ALREADY_IN_EVENT: 'já escalado(a) neste evento',
  BLOCKED: 'data bloqueada',
  UNAVAILABLE: 'indisponível no dia/período',
  CONFLICT: 'escalado(a) em outro evento no mesmo horário',
  SAME_DAY: 'já escalado(a) em outro evento no dia',
  WEEKLY_LIMIT: 'passaria do limite de dias na semana',
};

/** Quem recusou não ocupa a vaga. */
export const HOLDS_SLOT = { status: { not: ScaleVolunteeringStatus.DECLINED } } satisfies Prisma.ScaleVolunteeringWhereInput;

/**
 * Quem recusou e quer voltar só entra se ainda couber na vaga.
 * Trava a vaga até o fim da transação, para dois não ocuparem o último lugar juntos.
 */
export async function assertSlotHasRoom(tx: Prisma.TransactionClient, slotId: string, message: string) {
  await tx.$queryRaw`SELECT id FROM scale_slots WHERE id = ${slotId}::uuid FOR UPDATE`;
  const slot = await tx.scaleSlot.findUniqueOrThrow({
    where: { id: slotId },
    select: { maxVolunteers: true, _count: { select: { volunteerings: { where: HOLDS_SLOT } } } },
  });
  if (slot._count.volunteerings >= slot.maxVolunteers) throw new BadRequestException(message);
}
export const SLOT_TAKEN = 'A vaga já foi preenchida por outra pessoa. Fale com o líder do seu ministério.';
