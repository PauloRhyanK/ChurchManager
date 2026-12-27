import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ScaleVolunteeringStatus } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CalendarQueryDto,
  CreateEventDto,
  ListEventsQueryDto,
  SaveSlotsDto,
  UpdateEventDto,
} from './dto/schedules.dto';
import { ScaleHistoryService } from './scale-history.service';
import {
  HOLDS_SLOT,
  endOfLocalDay,
  eventEnd,
  localParts,
  localToDate,
  notFound,
  occurrenceDates,
  startOfLocalDay,
} from './schedules.shared';

type Scope = 'this' | 'series';
type SlotTemplate = { roleId: string; minVolunteers: number; maxVolunteers: number; sortOrder: number };

const EVENT_INCLUDE = {
  schedules: {
    include: {
      slots: {
        orderBy: { sortOrder: 'asc' as const },
        include: { role: { select: { name: true } }, volunteerings: { select: { status: true } } },
      },
    },
  },
} satisfies Prisma.ScaleEventInclude;
type EventWithSchedules = Prisma.ScaleEventGetPayload<{ include: typeof EVENT_INCLUDE }>;

@Injectable()
export class ScaleEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly history: ScaleHistoryService,
  ) {}

  // ---------- leitura ----------
  async list(tenantId: string, q: ListEventsQueryDto): Promise<Paged<unknown>> {
    const from = q.from ? startOfLocalDay(q.from) : startOfLocalDay(localParts(new Date()).date);
    const and: Prisma.ScaleEventWhereInput[] = [];
    if (q.status === 'EMPTY') and.push({ volunteerings: { none: {} } });
    if (q.status === 'DRAFT') and.push({ volunteerings: { some: { status: ScaleVolunteeringStatus.NOT_NOTIFIED } } });
    if (q.status === 'DONE') {
      and.push({ volunteerings: { some: {} } }, { volunteerings: { none: { status: ScaleVolunteeringStatus.NOT_NOTIFIED } } });
    }
    const where: Prisma.ScaleEventWhereInput = {
      tenantId,
      startsAt: { gte: from, ...(q.to && { lte: endOfLocalDay(q.to) }) },
      ...(q.q && { name: { contains: q.q, mode: 'insensitive' } }),
      ...(q.ministryId && { schedules: { some: { ministryId: q.ministryId } } }),
      ...(and.length && { AND: and }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.scaleEvent.count({ where }),
      this.prisma.scaleEvent.findMany({ where, orderBy: { startsAt: 'asc' }, ...pageArgs(q), include: EVENT_INCLUDE }),
    ]);
    return toPaged(await this.serialize(tenantId, rows), total, q);
  }

  async calendar(tenantId: string, q: CalendarQueryDto) {
    const rows = await this.prisma.scaleEvent.findMany({
      where: {
        tenantId,
        startsAt: { gte: startOfLocalDay(q.from), lte: endOfLocalDay(q.to) },
        ...(q.ministryId && { schedules: { some: { ministryId: q.ministryId } } }),
      },
      select: { startsAt: true },
    });
    const dots = new Map<string, number>();
    for (const r of rows) {
      const d = localParts(r.startsAt).date;
      dots.set(d, (dots.get(d) ?? 0) + 1);
    }
    return { items: [...dots].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)) };
  }

  async get(tenantId: string, id: string) {
    const row = await this.prisma.scaleEvent.findFirst({ where: { id, tenantId }, include: EVENT_INCLUDE });
    if (!row) notFound('Evento');
    const [item] = await this.serialize(tenantId, [row]);
    return item;
  }

  /** Cultos e eventos já cadastrados que podem virar evento escalável. */
  async sources(tenantId: string, from?: string) {
    const start = from ?? localParts(new Date()).date;
    const startDate = new Date(`${start}T00:00:00Z`);
    const [worships, events, used] = await Promise.all([
      this.prisma.worshipService.findMany({
        where: { tenantId, date: { gte: startDate } },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
        take: 40,
        select: { id: true, name: true, date: true, startTime: true },
      }),
      this.prisma.event.findMany({
        where: { tenantId, date: { gte: startDate } },
        orderBy: [{ date: 'asc' }, { timeStart: 'asc' }],
        take: 40,
        select: { id: true, title: true, date: true, timeStart: true },
      }),
      this.prisma.scaleEvent.findMany({
        where: { tenantId, OR: [{ worshipServiceId: { not: null } }, { eventId: { not: null } }] },
        select: { worshipServiceId: true, eventId: true },
      }),
    ]);
    const usedW = new Set(used.map((u) => u.worshipServiceId).filter(Boolean));
    const usedE = new Set(used.map((u) => u.eventId).filter(Boolean));
    return {
      worshipServices: worships.map((w) => ({
        id: w.id,
        name: w.name,
        date: w.date.toISOString().slice(0, 10),
        time: w.startTime,
        used: usedW.has(w.id),
      })),
      events: events.map((e) => ({
        id: e.id,
        name: e.title,
        date: e.date.toISOString().slice(0, 10),
        time: e.timeStart ? e.timeStart.toISOString().slice(11, 16) : null,
        used: usedE.has(e.id),
      })),
    };
  }

  // ---------- criação ----------
  async create(tenantId: string, actorId: string, dto: CreateEventDto) {
    let { name, date, startTime, endTime, location } = dto;
    let description = dto.description ?? null;
    if (dto.worshipServiceId) {
      const ws = await this.prisma.worshipService.findFirst({ where: { id: dto.worshipServiceId, tenantId } });
      if (!ws) throw new BadRequestException('Culto não encontrado.');
      name ??= ws.name;
      date ??= ws.date.toISOString().slice(0, 10);
      startTime ??= ws.startTime;
    }
    if (dto.eventId) {
      const ev = await this.prisma.event.findFirst({ where: { id: dto.eventId, tenantId } });
      if (!ev) throw new BadRequestException('Evento não encontrado.');
      name ??= ev.title;
      date ??= ev.date.toISOString().slice(0, 10);
      startTime ??= ev.timeStart?.toISOString().slice(11, 16);
      endTime ??= ev.timeEnd?.toISOString().slice(11, 16) ?? null;
      location ??= ev.location;
    }
    if (!name) throw new BadRequestException('Informe o nome do evento.');
    if (!date) throw new BadRequestException('Informe a data do evento.');
    if (!startTime) throw new BadRequestException('Informe a hora do evento.');
    if (endTime && endTime <= startTime) throw new BadRequestException('A hora final deve ser depois da inicial.');
    if (!!dto.periodicity !== !!dto.repeatUntil) {
      throw new BadRequestException('Para repetir, informe a periodicidade e a data final.');
    }

    // Funções a copiar (de outro evento) e ministérios.
    let templates = new Map<string, SlotTemplate[]>();
    let ministryIds = [...new Set(dto.ministryIds)];
    let omitted = 0;
    if (dto.copyFromEventId) {
      const src = await this.prisma.scaleEvent.findFirst({
        where: { id: dto.copyFromEventId, tenantId },
        include: { schedules: { include: { slots: { include: { role: { select: { active: true } } } } } } },
      });
      if (!src) throw new BadRequestException('Evento de origem não encontrado.');
      if (!ministryIds.length) ministryIds = src.schedules.map((s) => s.ministryId);
      for (const s of src.schedules) {
        const ok = s.slots.filter((sl) => sl.role.active);
        omitted += s.slots.length - ok.length;
        templates.set(
          s.ministryId,
          ok.map((sl) => ({ roleId: sl.roleId, minVolunteers: sl.minVolunteers, maxVolunteers: sl.maxVolunteers, sortOrder: sl.sortOrder })),
        );
      }
    }
    if (ministryIds.length) {
      const found = await this.prisma.ministry.count({ where: { tenantId, id: { in: ministryIds } } });
      if (found !== ministryIds.length) throw new BadRequestException('Algum ministério não foi encontrado.');
    }
    if (!templates.size) templates = new Map();
    if (dto.branchId && !(await this.prisma.churchBranch.count({ where: { id: dto.branchId, tenantId } }))) {
      throw new BadRequestException('Filial não encontrada.');
    }

    const dates = dto.periodicity ? occurrenceDates(date, dto.periodicity, dto.repeatUntil!) : [date];
    const worships =
      dates.length > 1 && dto.worshipServiceId
        ? await this.prisma.worshipService.findMany({
            where: { tenantId, date: { in: dates.map((d) => new Date(`${d}T00:00:00Z`)) } },
            select: { id: true, date: true, startTime: true },
          })
        : [];
    const firstId = randomUUID();
    const seriesId = dates.length > 1 ? firstId : null;

    const created = await this.prisma.$transaction(async (tx) => {
      const ids: string[] = [];
      for (let i = 0; i < dates.length; i++) {
        const d = dates[i];
        const id = i === 0 ? firstId : randomUUID();
        const match = i === 0 ? dto.worshipServiceId : worships.find((w) => w.date.toISOString().slice(0, 10) === d && w.startTime === startTime)?.id;
        await tx.scaleEvent.create({
          data: {
            id,
            tenantId,
            name,
            description,
            startsAt: localToDate(d, startTime),
            endsAt: endTime ? localToDate(d, endTime) : null,
            location: location ?? null,
            branchId: dto.branchId ?? null,
            worshipServiceId: match ?? null,
            eventId: i === 0 ? (dto.eventId ?? null) : null,
            seriesId,
            periodicity: dto.periodicity ?? null,
            repeatUntil: dto.repeatUntil ? new Date(`${dto.repeatUntil}T00:00:00Z`) : null,
            createdById: actorId,
          },
        });
        for (const ministryId of ministryIds) {
          const schedule = await tx.scaleEventSchedule.create({ data: { tenantId, eventId: id, ministryId } });
          const slots = templates.get(ministryId) ?? [];
          if (slots.length) {
            await tx.scaleSlot.createMany({ data: slots.map((s) => ({ ...s, tenantId, scheduleId: schedule.id })) });
          }
        }
        await this.history.add(tenantId, id, { id: actorId }, 'EVENT_CREATED', `Evento criado${dates.length > 1 ? ` (${i + 1} de ${dates.length})` : ''}.`, tx);
        ids.push(id);
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleEvent', entityId: firstId, action: 'CREATE', after: { name, date, count: ids.length } },
        tx,
      );
      return ids;
    });
    return { id: created[0], count: created.length, omittedRoles: omitted };
  }

  // ---------- edição ----------
  private async targets(tenantId: string, id: string, scope: Scope | undefined) {
    const base = await this.prisma.scaleEvent.findFirst({ where: { id, tenantId } });
    if (!base) notFound('Evento');
    if (scope === 'series' && base.seriesId) {
      const list = await this.prisma.scaleEvent.findMany({
        where: { tenantId, seriesId: base.seriesId, startsAt: { gte: base.startsAt } },
        orderBy: { startsAt: 'asc' },
      });
      return { base, list };
    }
    return { base, list: [base] };
  }

  async update(tenantId: string, actorId: string, id: string, dto: UpdateEventDto, scope?: Scope) {
    const { base, list } = await this.targets(tenantId, id, scope);
    const baseLocal = localParts(base.startsAt);
    const deltaDays = dto.date ? Math.round((Date.parse(`${dto.date}T00:00:00Z`) - Date.parse(`${baseLocal.date}T00:00:00Z`)) / 86400000) : 0;
    if (dto.worshipServiceId) {
      const ws = await this.prisma.worshipService.findFirst({ where: { id: dto.worshipServiceId, tenantId }, select: { id: true } });
      if (!ws) throw new BadRequestException('Culto não encontrado.');
    }
    if (dto.eventId) {
      const ev = await this.prisma.event.findFirst({ where: { id: dto.eventId, tenantId }, select: { id: true } });
      if (!ev) throw new BadRequestException('Evento não encontrado.');
    }
    await this.prisma.$transaction(async (tx) => {
      for (const ev of list) {
        const cur = localParts(ev.startsAt);
        const date = deltaDays ? addDays(cur.date, deltaDays) : cur.date;
        const time = dto.startTime ?? cur.time;
        const endTime =
          dto.endTime === undefined ? (ev.endsAt ? localParts(ev.endsAt).time : null) : dto.endTime;
        if (endTime && endTime <= time) throw new BadRequestException('A hora final deve ser depois da inicial.');
        const startsAt = localToDate(date, time);
        const endsAt = endTime ? localToDate(date, endTime) : null;
        await tx.scaleEvent.update({
          where: { id: ev.id },
          data: {
            ...(dto.name !== undefined && { name: dto.name }),
            ...(dto.description !== undefined && { description: dto.description }),
            ...(dto.location !== undefined && { location: dto.location }),
            startsAt,
            endsAt,
            ...(ev.id === base.id && dto.worshipServiceId !== undefined && { worshipServiceId: dto.worshipServiceId }),
            ...(ev.id === base.id && dto.eventId !== undefined && { eventId: dto.eventId }),
          },
        });
        // Os links de confirmação já enviados valem até um dia depois do fim, também na data nova.
        await tx.scaleVolunteeringToken.updateMany({
          where: { tenantId, volunteering: { eventId: ev.id } },
          data: { expiresAt: new Date(eventEnd(startsAt, endsAt).getTime() + 24 * 3600 * 1000) },
        });
        await this.history.add(tenantId, ev.id, { id: actorId }, 'EVENT_UPDATED', 'Dados do evento alterados.', tx);
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleEvent', entityId: id, action: 'UPDATE', after: { ...dto, scope: scope ?? 'this', count: list.length } },
        tx,
      );
    });
    return this.get(tenantId, id);
  }

  async remove(tenantId: string, actorId: string, id: string, scope?: Scope) {
    const { list } = await this.targets(tenantId, id, scope);
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleEvent.deleteMany({ where: { tenantId, id: { in: list.map((e) => e.id) } } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleEvent', entityId: id, action: 'DELETE', meta: { count: list.length } },
        tx,
      );
    });
    return { ok: true, removed: list.length };
  }

  /** Inclui ou retira ministérios do evento (e dos próximos, se `series`). */
  async setMinistries(tenantId: string, actorId: string, id: string, ministryIds: string[], scope?: Scope) {
    const ids = [...new Set(ministryIds)];
    if (ids.length) {
      const found = await this.prisma.ministry.count({ where: { tenantId, id: { in: ids } } });
      if (found !== ids.length) throw new BadRequestException('Algum ministério não foi encontrado.');
    }
    const { list } = await this.targets(tenantId, id, scope);
    await this.prisma.$transaction(async (tx) => {
      for (const ev of list) {
        const cur = await tx.scaleEventSchedule.findMany({ where: { eventId: ev.id }, include: { _count: { select: { volunteerings: true } } } });
        for (const s of cur.filter((c) => !ids.includes(c.ministryId))) {
          if (s._count.volunteerings > 0) {
            throw new BadRequestException('Este ministério tem voluntários escalados. Limpe a escala antes de retirá-lo.');
          }
          await tx.scaleEventSchedule.delete({ where: { id: s.id } });
        }
        for (const ministryId of ids.filter((m) => !cur.some((c) => c.ministryId === m))) {
          await tx.scaleEventSchedule.create({ data: { tenantId, eventId: ev.id, ministryId } });
        }
        await this.history.add(tenantId, ev.id, { id: actorId }, 'MINISTRIES_CHANGED', 'Ministérios do evento alterados.', tx);
      }
    });
    return this.get(tenantId, id);
  }

  /** Define as vagas (função × mínimo/máximo) de um ministério no evento (e nos próximos, se `series`). */
  async saveSlots(tenantId: string, actorId: string, id: string, ministryId: string, dto: SaveSlotsDto, scope?: Scope) {
    const roleIds = dto.items.map((i) => i.roleId);
    if (new Set(roleIds).size !== roleIds.length) throw new BadRequestException('Função repetida.');
    for (const i of dto.items) {
      if (i.minVolunteers > i.maxVolunteers) throw new BadRequestException('O mínimo não pode passar do máximo.');
    }
    const roles = await this.prisma.scaleRole.count({ where: { tenantId, ministryId, active: true, id: { in: roleIds } } });
    if (roles !== roleIds.length) throw new BadRequestException('Alguma função não pertence a este ministério.');
    const { list } = await this.targets(tenantId, id, scope);
    await this.prisma.$transaction(async (tx) => {
      for (const ev of list) {
        const schedule =
          (await tx.scaleEventSchedule.findUnique({ where: { eventId_ministryId: { eventId: ev.id, ministryId } } })) ??
          (await tx.scaleEventSchedule.create({ data: { tenantId, eventId: ev.id, ministryId } }));
        const existing = await tx.scaleSlot.findMany({ where: { scheduleId: schedule.id }, include: { _count: { select: { volunteerings: true } }, role: { select: { name: true } } } });
        for (const s of existing.filter((e) => !roleIds.includes(e.roleId))) {
          if (s._count.volunteerings > 0) {
            throw new BadRequestException(`A função "${s.role.name}" tem voluntário escalado e não pode ser removida.`);
          }
          await tx.scaleSlot.delete({ where: { id: s.id } });
        }
        for (let idx = 0; idx < dto.items.length; idx++) {
          const it = dto.items[idx];
          const cur = existing.find((e) => e.roleId === it.roleId);
          const holding = cur ? await tx.scaleVolunteering.count({ where: { slotId: cur.id, ...HOLDS_SLOT } }) : 0;
          if (cur && holding > it.maxVolunteers) {
            throw new BadRequestException(`A função "${cur.role.name}" já tem ${holding} voluntário(s); o máximo não pode ser menor.`);
          }
          await tx.scaleSlot.upsert({
            where: { scheduleId_roleId: { scheduleId: schedule.id, roleId: it.roleId } },
            create: { tenantId, scheduleId: schedule.id, roleId: it.roleId, minVolunteers: it.minVolunteers, maxVolunteers: it.maxVolunteers, sortOrder: idx },
            update: { minVolunteers: it.minVolunteers, maxVolunteers: it.maxVolunteers, sortOrder: idx },
          });
        }
        await this.history.add(tenantId, ev.id, { id: actorId }, 'SLOTS_CHANGED', 'Funções e vagas da escala alteradas.', tx);
      }
    });
    return this.get(tenantId, id);
  }

  // ---------- serialização ----------
  private async serialize(tenantId: string, rows: EventWithSchedules[]) {
    const ministryIds = [...new Set(rows.flatMap((r) => r.schedules.map((s) => s.ministryId)))];
    const ministries = ministryIds.length
      ? await this.prisma.ministry.findMany({ where: { tenantId, id: { in: ministryIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(ministries.map((m) => [m.id, m.name]));
    return rows.map((r) => {
      const start = localParts(r.startsAt);
      let total = 0;
      let draft = 0;
      const mins = r.schedules.map((s) => {
        let filled = 0;
        let notNotified = 0;
        const slots = s.slots.map((sl) => {
          const holding = sl.volunteerings.filter((v) => v.status !== ScaleVolunteeringStatus.DECLINED).length;
          filled += holding;
          notNotified += sl.volunteerings.filter((v) => v.status === ScaleVolunteeringStatus.NOT_NOTIFIED).length;
          return { slotId: sl.id, roleId: sl.roleId, roleName: sl.role.name, min: sl.minVolunteers, max: sl.maxVolunteers, filled: holding };
        });
        total += filled;
        draft += notNotified;
        return {
          ministryId: s.ministryId,
          name: names.get(s.ministryId) ?? 'Ministério',
          scheduleId: s.id,
          needed: s.slots.reduce((a, b) => a + b.minVolunteers, 0),
          filled,
          notNotified,
          notifiedAt: s.notifiedAt,
          slots,
        };
      });
      return {
        id: r.id,
        name: r.name,
        description: r.description,
        date: start.date,
        time: start.time,
        endTime: r.endsAt ? localParts(r.endsAt).time : null,
        startsAt: r.startsAt,
        location: r.location,
        worshipServiceId: r.worshipServiceId,
        eventId: r.eventId,
        seriesId: r.seriesId,
        periodicity: r.periodicity,
        repeatUntil: r.repeatUntil ? r.repeatUntil.toISOString().slice(0, 10) : null,
        status: total === 0 ? 'EMPTY' : draft > 0 ? 'DRAFT' : 'DONE',
        ministries: mins,
      };
    });
  }
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
