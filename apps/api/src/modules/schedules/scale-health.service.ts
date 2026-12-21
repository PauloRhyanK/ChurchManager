import { Injectable } from '@nestjs/common';
import { ScaleSwapStatus, ScaleVolunteeringStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { HealthQueryDto } from './dto/schedules-ops.dto';
import { ScaleSettingsService } from './scale-settings.service';
import { endOfLocalDay, localParts, memberDisplayName, startOfLocalDay, weekStartOf } from './schedules.shared';

const S = ScaleVolunteeringStatus;
const DAY = 24 * 3600 * 1000;

export type HealthLevel = 'OK' | 'WARNING' | 'CRITICAL';
export interface Issue {
  kind: string;
  severity: 'WARNING' | 'CRITICAL';
  message: string;
}

export interface EventHealth {
  eventId: string;
  scheduleId: string;
  ministryId: string;
  ministryName: string;
  name: string;
  date: string;
  time: string;
  level: HealthLevel;
  counts: { belowMin: number; pending: number; notNotified: number; declined: number; swapRequested: number; conflicts: number };
  issues: Issue[];
}

/** Saúde da escala: o que falta resolver por evento e por ministério. */
@Injectable()
export class ScaleHealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ScaleSettingsService,
  ) {}

  /** Dias da semana (por pessoa) que passam do limite, entre os voluntariados dados. */
  async weeklyExcess(
    tenantId: string,
    memberIds: string[],
    maxDaysPerWeek: number,
    range: { from: Date; to: Date },
  ): Promise<Map<string, Set<string>>> {
    const rows = memberIds.length
      ? await this.prisma.scaleVolunteering.findMany({
          where: {
            tenantId,
            memberId: { in: memberIds },
            status: { not: S.DECLINED },
            event: { startsAt: { gte: new Date(range.from.getTime() - 7 * DAY), lt: new Date(range.to.getTime() + 7 * DAY) } },
          },
          select: { memberId: true, event: { select: { startsAt: true } } },
        })
      : [];
    const weeks = new Map<string, Set<string>>();
    for (const r of rows) {
      const date = localParts(r.event.startsAt).date;
      const key = `${r.memberId}|${weekStartOf(date)}`;
      const set = weeks.get(key) ?? new Set();
      set.add(date);
      weeks.set(key, set);
    }
    const out = new Map<string, Set<string>>();
    for (const [key, dates] of weeks) {
      if (dates.size > maxDaysPerWeek) {
        const [memberId] = key.split('|');
        const set = out.get(memberId) ?? new Set();
        for (const d of dates) set.add(d);
        out.set(memberId, set);
      }
    }
    return out;
  }

  async health(tenantId: string, q: HealthQueryDto) {
    const today = localParts(new Date()).date;
    const from = startOfLocalDay(q.from ?? today);
    const to = endOfLocalDay(q.to ?? new Date(from.getTime() + 30 * DAY).toISOString().slice(0, 10));
    const schedules = await this.prisma.scaleEventSchedule.findMany({
      where: { tenantId, ...(q.ministryId && { ministryId: q.ministryId }), event: { startsAt: { gte: from, lte: to } } },
      orderBy: { event: { startsAt: 'asc' } },
      include: {
        event: true,
        slots: { orderBy: { sortOrder: 'asc' }, include: { role: { select: { name: true } } } },
        volunteerings: { include: { swapRequests: { where: { status: ScaleSwapStatus.OPEN }, select: { id: true } } } },
      },
    });
    const ministryIds = [...new Set(schedules.map((s) => s.ministryId))];
    const memberIds = [...new Set(schedules.flatMap((s) => s.volunteerings.map((v) => v.memberId)))];
    const [ministries, members] = await Promise.all([
      this.prisma.ministry.findMany({ where: { tenantId, id: { in: ministryIds } }, select: { id: true, name: true } }),
      memberIds.length
        ? this.prisma.member.findMany({ where: { tenantId, id: { in: memberIds } }, select: { id: true, fullName: true, socialName: true } })
        : [],
    ]);
    const mName = new Map(ministries.map((m) => [m.id, m.name]));
    const names = new Map(members.map((m) => [m.id, memberDisplayName(m)]));
    const limits = new Map<string, number>();
    for (const id of ministryIds) limits.set(id, (await this.settings.resolve(tenantId, id)).maxDaysPerWeek);
    const weekCache = new Map<number, Map<string, Set<string>>>();
    const excessFor = async (limit: number) => {
      if (!weekCache.has(limit)) weekCache.set(limit, await this.weeklyExcess(tenantId, memberIds, limit, { from, to }));
      return weekCache.get(limit)!;
    };

    const events: EventHealth[] = [];
    for (const sc of schedules) {
      const issues: Issue[] = [];
      const p = localParts(sc.event.startsAt);
      const active = sc.volunteerings.filter((v) => v.status !== S.DECLINED);
      let belowMin = 0;
      for (const sl of sc.slots) {
        const n = active.filter((v) => v.slotId === sl.id).length;
        if (n < sl.minVolunteers) {
          belowMin += 1;
          issues.push({ kind: 'BELOW_MIN', severity: 'CRITICAL', message: `${sl.role.name}: ${n} de ${sl.minVolunteers} vaga(s) preenchida(s).` });
        }
      }
      if (!sc.slots.length) issues.push({ kind: 'NO_SLOTS', severity: 'WARNING', message: 'Escala sem vagas definidas.' });
      const pending = sc.volunteerings.filter((v) => v.status === S.PENDING);
      const notNotified = sc.volunteerings.filter((v) => v.status === S.NOT_NOTIFIED);
      const declined = sc.volunteerings.filter((v) => v.status === S.DECLINED);
      const swaps = sc.volunteerings.filter((v) => v.status === S.SWAP_REQUESTED);
      if (notNotified.length) issues.push({ kind: 'NOT_NOTIFIED', severity: 'WARNING', message: `${notNotified.length} voluntário(s) ainda não notificado(s).` });
      for (const v of pending) issues.push({ kind: 'PENDING', severity: 'WARNING', message: `${names.get(v.memberId) ?? 'Pessoa'} ainda não respondeu.` });
      for (const v of declined) {
        issues.push({ kind: 'DECLINED', severity: 'WARNING', message: `${names.get(v.memberId) ?? 'Pessoa'} recusou${v.declineReason ? `: ${v.declineReason}` : '.'}` });
      }
      for (const v of swaps) issues.push({ kind: 'SWAP', severity: 'WARNING', message: `${names.get(v.memberId) ?? 'Pessoa'} pediu troca.` });
      let conflicts = 0;
      const over = await excessFor(limits.get(sc.ministryId) ?? 2);
      for (const v of active) {
        const codes = v.warning ? v.warning.split(',') : [];
        const weekly = over.get(v.memberId)?.has(p.date) ?? false;
        if (codes.length || weekly) {
          conflicts += 1;
          const parts = codes.map((c) => ({ BLOCKED: 'data bloqueada', UNAVAILABLE: 'indisponível', CONFLICT: 'conflito de horário', SAME_DAY: 'outro evento no dia' })[c] ?? c);
          if (weekly) parts.push('acima do limite de dias na semana');
          issues.push({ kind: 'CONFLICT', severity: 'WARNING', message: `${names.get(v.memberId) ?? 'Pessoa'}: ${parts.join(', ')}.` });
        }
      }
      const level: HealthLevel = belowMin > 0 ? 'CRITICAL' : issues.length ? 'WARNING' : 'OK';
      events.push({
        eventId: sc.eventId,
        scheduleId: sc.id,
        ministryId: sc.ministryId,
        ministryName: mName.get(sc.ministryId) ?? '',
        name: sc.event.name,
        date: p.date,
        time: p.time,
        level,
        counts: {
          belowMin,
          pending: pending.length,
          notNotified: notNotified.length,
          declined: declined.length,
          swapRequested: swaps.length,
          conflicts,
        },
        issues,
      });
    }
    const byMinistry = ministries
      .map((m) => {
        const list = events.filter((e) => e.ministryId === m.id);
        const critical = list.filter((e) => e.level === 'CRITICAL').length;
        const warning = list.filter((e) => e.level === 'WARNING').length;
        return {
          ministryId: m.id,
          name: m.name,
          level: (critical ? 'CRITICAL' : warning ? 'WARNING' : 'OK') as HealthLevel,
          events: list.length,
          critical,
          warning,
          ok: list.length - critical - warning,
          issues: list.reduce((n, e) => n + e.issues.length, 0),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return {
      from: localParts(from).date,
      to: localParts(to).date,
      summary: {
        events: events.length,
        critical: events.filter((e) => e.level === 'CRITICAL').length,
        warning: events.filter((e) => e.level === 'WARNING').length,
        ok: events.filter((e) => e.level === 'OK').length,
        issues: events.reduce((n, e) => n + e.issues.length, 0),
      },
      byMinistry,
      events,
    };
  }
}
