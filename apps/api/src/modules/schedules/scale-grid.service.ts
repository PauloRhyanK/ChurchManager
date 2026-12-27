import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ScaleRoleStatus, ScaleVolunteeringStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AssignDto, CandidatesQueryDto, GridQueryDto, NotifyDto } from './dto/schedules.dto';
import { ScaleHistoryService } from './scale-history.service';
import { ScaleNotifyService, formatWhen, type AssignmentLine } from './scale-notify.service';
import { ScaleHealthService } from './scale-health.service';
import { ResolvedScaleSettings, ScaleSettingsService } from './scale-settings.service';
import { ScaleTokensService } from './scale-tokens.service';
import {
  HOLDS_SLOT,
  WARNING_LABELS,
  assertSlotHasRoom,
  eventEnd,
  localParts,
  memberDisplayName,
  notFound,
  periodOfHour,
} from './schedules.shared';

const NOT_NOTIFIED = ScaleVolunteeringStatus.NOT_NOTIFIED;
const SAME_DAY_LABEL = 'já está escalado em outro evento no mesmo dia';
const label = (code: string) => (code === 'SAME_DAY' ? SAME_DAY_LABEL : (WARNING_LABELS[code] ?? code));

type SlotCtx = Prisma.ScaleSlotGetPayload<{
  include: { role: true; schedule: { include: { event: true } }; _count: { select: { volunteerings: true } } };
}>;

interface MemberEval {
  hasRole: boolean;
  priority: number | null;
  warnings: string[];
}

@Injectable()
export class ScaleGridService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: ScaleSettingsService,
    private readonly history: ScaleHistoryService,
    private readonly notifier: ScaleNotifyService,
    private readonly tokens: ScaleTokensService,
    private readonly health: ScaleHealthService,
  ) {}

  // ---------- grade ----------
  async grid(tenantId: string, q: GridQueryDto) {
    const ministry = await this.prisma.ministry.findFirst({ where: { id: q.ministryId, tenantId }, select: { id: true, name: true } });
    if (!ministry) notFound('Ministério');
    const events = await this.prisma.scaleEvent.findMany({
      where: { tenantId, id: { in: q.eventIds } },
      orderBy: { startsAt: 'asc' },
      include: {
        schedules: {
          where: { ministryId: q.ministryId },
          include: {
            slots: {
              orderBy: { sortOrder: 'asc' },
              include: {
                role: { select: { id: true, name: true, isGeneric: true, sortOrder: true, area: { select: { name: true } } } },
                volunteerings: { orderBy: { createdAt: 'asc' } },
              },
            },
          },
        },
      },
    });
    const memberIds = [...new Set(events.flatMap((e) => e.schedules.flatMap((s) => s.slots.flatMap((sl) => sl.volunteerings.map((v) => v.memberId)))))];
    const members = memberIds.length
      ? await this.prisma.member.findMany({ where: { tenantId, id: { in: memberIds } }, select: { id: true, fullName: true, socialName: true } })
      : [];
    const names = new Map(members.map((m) => [m.id, memberDisplayName(m)]));
    const rowsMap = new Map<string, { roleId: string; name: string; areaName: string | null; isGeneric: boolean; order: number }>();
    for (const e of events) {
      for (const s of e.schedules) {
        for (const sl of s.slots) {
          if (!rowsMap.has(sl.roleId)) {
            rowsMap.set(sl.roleId, {
              roleId: sl.roleId,
              name: sl.role.name,
              areaName: sl.role.area?.name ?? null,
              isGeneric: sl.role.isGeneric,
              order: sl.sortOrder,
            });
          }
        }
      }
    }
    const rows = [...rowsMap.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'pt-BR'));
    return {
      ministry,
      settings: await this.settings.resolve(tenantId, q.ministryId),
      rows: rows.map(({ order: _o, ...r }) => r),
      events: events.map((e) => {
        const p = localParts(e.startsAt);
        const sched = e.schedules[0] ?? null;
        const cells: Record<string, unknown> = {};
        for (const sl of sched?.slots ?? []) {
          cells[sl.roleId] = {
            slotId: sl.id,
            min: sl.minVolunteers,
            max: sl.maxVolunteers,
            volunteers: sl.volunteerings.map((v) => ({
              id: v.id,
              memberId: v.memberId,
              name: names.get(v.memberId) ?? 'Pessoa',
              status: v.status,
              warnings: v.warning ? v.warning.split(',') : [],
              autoAssigned: v.autoAssigned,
            })),
          };
        }
        return {
          id: e.id,
          name: e.name,
          date: p.date,
          time: p.time,
          startsAt: e.startsAt,
          worshipServiceId: e.worshipServiceId,
          seriesId: e.seriesId,
          scheduleId: sched?.id ?? null,
          notifiedAt: sched?.notifiedAt ?? null,
          cells,
        };
      }),
    };
  }

  // ---------- candidatos ----------
  private async slotCtx(tenantId: string, slotId: string): Promise<SlotCtx> {
    const slot = await this.prisma.scaleSlot.findFirst({
      where: { id: slotId, tenantId },
      include: { role: true, schedule: { include: { event: true } }, _count: { select: { volunteerings: { where: HOLDS_SLOT } } } },
    });
    if (!slot) notFound('Vaga');
    return slot;
  }

  private async evaluate(tenantId: string, memberIds: string[], slot: SlotCtx, settings: ResolvedScaleSettings): Promise<Map<string, MemberEval>> {
    const ev = slot.schedule.event;
    const end = eventEnd(ev.startsAt, ev.endsAt);
    const local = localParts(ev.startsAt);
    const period = periodOfHour(local.hour);
    const [roles, avail, blocks, others] = await Promise.all([
      this.prisma.scaleVolunteerRole.findMany({ where: { tenantId, memberId: { in: memberIds }, roleId: slot.roleId } }),
      this.prisma.scaleAvailability.findMany({ where: { tenantId, memberId: { in: memberIds } } }),
      this.prisma.scaleBlock.findMany({ where: { tenantId, memberId: { in: memberIds }, startsAt: { lt: end }, endsAt: { gt: ev.startsAt } } }),
      this.prisma.scaleVolunteering.findMany({
        where: {
          tenantId,
          memberId: { in: memberIds },
          eventId: { not: ev.id },
          status: { not: ScaleVolunteeringStatus.DECLINED },
          event: { startsAt: { gte: new Date(ev.startsAt.getTime() - 24 * 3600 * 1000), lt: new Date(end.getTime() + 24 * 3600 * 1000) } },
        },
        select: { memberId: true, event: { select: { startsAt: true, endsAt: true } } },
      }),
    ]);
    const out = new Map<string, MemberEval>();
    for (const id of memberIds) {
      const warnings: string[] = [];
      const role = roles.find((r) => r.memberId === id);
      let hasRole = !!role || slot.role.isGeneric;
      if (!role && !slot.role.isGeneric) warnings.push('NO_ROLE');
      else if (role && role.status !== ScaleRoleStatus.VALIDATED && settings.requireRoleValidation) {
        warnings.push('PENDING_ROLE');
        hasRole = false;
      }
      if (blocks.some((b) => b.memberId === id)) warnings.push('BLOCKED');
      const mine = avail.filter((a) => a.memberId === id);
      if (mine.length && !mine.some((a) => a.weekday === local.weekday && a.period === period)) warnings.push('UNAVAILABLE');
      const clashes = others.filter((o) => o.memberId === id);
      if (clashes.some((o) => o.event.startsAt < end && eventEnd(o.event.startsAt, o.event.endsAt) > ev.startsAt)) warnings.push('CONFLICT');
      else if (settings.oneSchedulePerDay && clashes.some((o) => localParts(o.event.startsAt).date === local.date)) warnings.push('SAME_DAY');
      out.set(id, { hasRole, priority: role?.priority ?? (slot.role.isGeneric ? 3 : null), warnings });
    }
    return out;
  }

  async candidates(tenantId: string, slotId: string, q: CandidatesQueryDto) {
    const slot = await this.slotCtx(tenantId, slotId);
    const ministryId = slot.schedule.ministryId;
    const settings = await this.settings.resolve(tenantId, ministryId);
    const [byRole, byMinistry, taken] = await Promise.all([
      this.prisma.scaleVolunteerRole.findMany({ where: { tenantId, role: { ministryId } }, select: { memberId: true }, distinct: ['memberId'] }),
      this.prisma.memberMinistry.findMany({ where: { tenantId, ministryId, leftAt: null }, select: { memberId: true } }),
      this.prisma.scaleVolunteering.findMany({ where: { slotId }, select: { memberId: true } }),
    ]);
    const takenIds = new Set(taken.map((t) => t.memberId));
    const pool = [...new Set([...byRole.map((r) => r.memberId), ...byMinistry.map((m) => m.memberId)])].filter((id) => !takenIds.has(id));
    const members = await this.prisma.member.findMany({
      where: {
        tenantId,
        archivedAt: null,
        id: { in: pool },
        ...(q.q && { OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { socialName: { contains: q.q, mode: 'insensitive' } }] }),
      },
      orderBy: { fullName: 'asc' },
      take: 200,
      select: { id: true, fullName: true, socialName: true },
    });
    const ev = await this.evaluate(tenantId, members.map((m) => m.id), slot, settings);
    const view = members.map((m) => {
      const e = ev.get(m.id)!;
      return {
        memberId: m.id,
        name: memberDisplayName(m),
        hasRole: e.hasRole,
        priority: e.priority,
        warnings: e.warnings.map((code) => ({ code, message: label(code) })),
      };
    });
    const available = view
      .filter((v) => v.hasRole && v.warnings.length === 0)
      .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9) || a.name.localeCompare(b.name, 'pt-BR'));
    const others = view
      .filter((v) => !(v.hasRole && v.warnings.length === 0))
      .sort((a, b) => a.warnings.length - b.warnings.length || a.name.localeCompare(b.name, 'pt-BR'));
    return { available, others };
  }

  // ---------- escalar / remover ----------
  async assign(tenantId: string, actorId: string, dto: AssignDto) {
    const slot = await this.slotCtx(tenantId, dto.slotId);
    if (slot._count.volunteerings >= slot.maxVolunteers) throw new BadRequestException('Esta vaga já está completa.');
    const member = await this.prisma.member.findFirst({
      where: { id: dto.memberId, tenantId, archivedAt: null },
      select: { id: true, fullName: true, socialName: true },
    });
    if (!member) throw new BadRequestException('Pessoa não encontrada.');
    const already = await this.prisma.scaleVolunteering.findUnique({ where: { slotId_memberId: { slotId: slot.id, memberId: member.id } } });
    if (already) throw new BadRequestException('Esta pessoa já está nessa vaga.');
    const settings = await this.settings.resolve(tenantId, slot.schedule.ministryId);
    const ev = (await this.evaluate(tenantId, [member.id], slot, settings)).get(member.id)!;
    if (ev.warnings.length && !dto.confirm) {
      return { ok: false as const, needsConfirmation: true as const, warnings: ev.warnings.map((code) => ({ code, message: label(code) })) };
    }
    const codes = ev.warnings.filter((c) => c === 'BLOCKED' || c === 'UNAVAILABLE' || c === 'CONFLICT' || c === 'SAME_DAY');
    const created = await this.prisma.$transaction(async (tx) => {
      await assertSlotHasRoom(tx, slot.id, 'Esta vaga já está completa.');
      if (dto.addRole && ev.warnings.includes('NO_ROLE')) {
        await tx.scaleVolunteerRole.upsert({
          where: { memberId_roleId: { memberId: member.id, roleId: slot.roleId } },
          create: { tenantId, memberId: member.id, roleId: slot.roleId, priority: 3, status: ScaleRoleStatus.VALIDATED },
          update: {},
        });
      }
      const v = await tx.scaleVolunteering.create({
        data: {
          tenantId,
          eventId: slot.schedule.eventId,
          scheduleId: slot.scheduleId,
          slotId: slot.id,
          roleId: slot.roleId,
          memberId: member.id,
          status: NOT_NOTIFIED,
          warning: codes.length ? codes.join(',') : null,
          createdById: actorId,
        },
      });
      await this.history.add(
        tenantId,
        slot.schedule.eventId,
        { id: actorId },
        'VOLUNTEER_ADDED',
        `${memberDisplayName(member)} escalado(a) como ${slot.role.name}${codes.length ? ' (com aviso)' : ''}.`,
        tx,
      );
      return v;
    });
    return { ok: true as const, id: created.id };
  }

  async remove(tenantId: string, actorId: string, id: string, notify: boolean) {
    const v = await this.prisma.scaleVolunteering.findFirst({
      where: { id, tenantId },
      include: { event: true, role: { select: { name: true } }, schedule: { select: { ministryId: true } } },
    });
    if (!v) notFound('Escala');
    const member = await this.prisma.member.findFirst({ where: { id: v.memberId, tenantId }, select: { fullName: true, socialName: true, email: true } });
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleVolunteering.delete({ where: { id } });
      await this.history.add(tenantId, v.eventId, { id: actorId }, 'VOLUNTEER_REMOVED', `${member ? memberDisplayName(member) : 'Pessoa'} removido(a) da função ${v.role.name}.`, tx);
    });
    let emailed = false;
    if (notify && v.status !== NOT_NOTIFIED && member?.email) {
      const [tenant, ministry] = await Promise.all([
        this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
        this.prisma.ministry.findFirst({ where: { id: v.schedule.ministryId }, select: { name: true } }),
      ]);
      emailed = await this.notifier.sendRemoval(member.email, memberDisplayName(member), tenant?.name ?? 'Igreja', {
        eventName: v.event.name,
        startsAt: v.event.startsAt,
        roleName: v.role.name,
        ministryName: ministry?.name ?? '',
      });
    }
    return { ok: true, wasNotified: v.status !== NOT_NOTIFIED, emailed };
  }

  // ---------- notificar / limpar ----------
  async notify(tenantId: string, actorId: string, dto: NotifyDto) {
    const settings = await this.settings.resolve(tenantId, dto.ministryId);
    const [tenant, ministry] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.ministry.findFirst({ where: { id: dto.ministryId, tenantId }, select: { name: true } }),
    ]);
    if (!ministry) notFound('Ministério');
    const vols = await this.prisma.scaleVolunteering.findMany({
      where: { tenantId, status: NOT_NOTIFIED, eventId: { in: dto.eventIds }, schedule: { ministryId: dto.ministryId } },
      include: { event: true, role: { select: { name: true } } },
      orderBy: { event: { startsAt: 'asc' } },
    });
    if (settings.blockOnWeeklyLimit && vols.length) {
      const times = vols.map((v) => v.event.startsAt.getTime());
      const over = await this.health.weeklyExcess(tenantId, [...new Set(vols.map((v) => v.memberId))], settings.maxDaysPerWeek, {
        from: new Date(Math.min(...times)),
        to: new Date(Math.max(...times)),
      });
      const offenders = vols.filter((v) => over.get(v.memberId)?.has(localParts(v.event.startsAt).date));
      if (offenders.length) {
        const people = await this.prisma.member.findMany({
          where: { tenantId, id: { in: [...new Set(offenders.map((o) => o.memberId))] } },
          select: { fullName: true, socialName: true },
        });
        throw new BadRequestException(
          `Notificação bloqueada: ${people.map((p) => memberDisplayName(p)).join(', ')} passa(m) do limite de ${settings.maxDaysPerWeek} dia(s) por semana. Remova o excesso ou ajuste a configuração.`,
        );
      }
    }
    if (!vols.length) return { notified: 0, autoConfirmed: settings.autoConfirm, members: [], panelUrl: this.notifier.panelUrl() };
    const now = new Date();
    const status = settings.autoConfirm ? ScaleVolunteeringStatus.CONFIRMED : ScaleVolunteeringStatus.PENDING;
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleVolunteering.updateMany({
        where: { id: { in: vols.map((v) => v.id) } },
        data: { status, notifiedAt: now, ...(settings.autoConfirm && { respondedAt: now }) },
      });
      const scheduleIds = [...new Set(vols.map((v) => v.scheduleId))];
      await tx.scaleEventSchedule.updateMany({ where: { id: { in: scheduleIds } }, data: { notifiedAt: now } });
      for (const eventId of new Set(vols.map((v) => v.eventId))) {
        const n = vols.filter((v) => v.eventId === eventId).length;
        await this.history.add(tenantId, eventId, { id: actorId }, 'NOTIFIED', `${n} voluntário(s) de ${ministry.name} notificado(s).`, tx);
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleEventSchedule', entityId: dto.ministryId, action: 'NOTIFY', meta: { count: vols.length, eventIds: dto.eventIds } },
        tx,
      );
    });
    const links = await this.tokens.issueMany(
      tenantId,
      vols.map((v) => ({ volunteeringId: v.id, expiresAt: new Date(eventEnd(v.event.startsAt, v.event.endsAt).getTime() + 24 * 3600 * 1000) })),
    );
    const memberIds = [...new Set(vols.map((v) => v.memberId))];
    const members = await this.prisma.member.findMany({
      where: { tenantId, id: { in: memberIds } },
      select: { id: true, fullName: true, socialName: true, email: true, phone: true },
    });
    const panelUrl = this.notifier.panelUrl();
    const result = [];
    for (const m of members) {
      const lines: AssignmentLine[] = vols
        .filter((v) => v.memberId === m.id)
        .map((v) => ({
          eventName: v.event.name,
          startsAt: v.event.startsAt,
          roleName: v.role.name,
          ministryName: ministry.name,
          confirmUrl: links.has(v.id) ? this.notifier.confirmUrl(links.get(v.id)!) : undefined,
        }));
      const name = memberDisplayName(m);
      const emailed = m.email ? await this.notifier.sendAssignments(m.email, name, tenant?.name ?? 'Igreja', lines, settings.autoConfirm) : false;
      const text = `Olá, ${name}! Você foi escalado(a): ${lines
        .map((l) => `${l.eventName} (${formatWhen(l.startsAt)}, ${l.roleName})${l.confirmUrl ? ` — ${settings.autoConfirm ? 'recusar' : 'confirmar ou recusar'}: ${l.confirmUrl}` : ''}`)
        .join('; ')}`;
      result.push({ memberId: m.id, name, phone: m.phone, hasEmail: !!m.email, emailed, text });
    }
    return { notified: vols.length, autoConfirmed: settings.autoConfirm, members: result, panelUrl };
  }

  /** Remove só quem ainda não foi notificado. */
  async clear(tenantId: string, actorId: string, dto: NotifyDto) {
    const where: Prisma.ScaleVolunteeringWhereInput = {
      tenantId,
      status: NOT_NOTIFIED,
      eventId: { in: dto.eventIds },
      schedule: { ministryId: dto.ministryId },
    };
    const found = await this.prisma.scaleVolunteering.findMany({ where, select: { eventId: true } });
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleVolunteering.deleteMany({ where });
      for (const eventId of new Set(found.map((f) => f.eventId))) {
        const n = found.filter((f) => f.eventId === eventId).length;
        await this.history.add(tenantId, eventId, { id: actorId }, 'SCHEDULE_CLEARED', `${n} voluntário(s) não notificado(s) removido(s).`, tx);
      }
    });
    return { removed: found.length };
  }
}
