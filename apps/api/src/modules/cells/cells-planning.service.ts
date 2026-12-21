import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CellLeaderRole, CellPlanningEventType, CellRoleKey, CellStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth-user';
import { CellsCommonService } from './cells-common.service';
import { CellsScopeService } from './cells-scope.service';
import { MODULE, addDays, dayStr, todayBr, toDay, weekdayOf } from './cells.shared';
import { CalendarQueryDto, MultiplyCellDto, PutRolesDto, SaveGoalsDto, SavePlanningEventDto, SaveRecessDto } from './dto/cells-extra.dto';

export const ROLE_LABEL: Record<CellRoleKey, string> = {
  WORSHIP: 'Louvor',
  HOSPITALITY: 'Recepção de visitantes',
  GROUP_ACTIVITY: 'Dinâmica e quebra-gelo',
  WEEKLY_ATTENDANCE: 'Registro de presença',
  CONNECTION_EVENTS: 'Eventos do grupo',
};
const ROLE_ORDER = Object.keys(ROLE_LABEL) as CellRoleKey[];

export type CalendarItem = {
  id: string;
  kind: 'PLANNING' | 'MEETING' | 'RECESS' | 'GENERAL_RECESS' | 'MULTIPLICATION' | 'BIRTHDAY';
  title: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  type: CellPlanningEventType | null;
  cellId: string | null;
  cellName: string | null;
  /** Reunião prevista que já tem lançamento (ou foi cancelada). */
  meetingId?: string | null;
  canceled?: boolean;
  description?: string | null;
};

const MAX_WINDOW_DAYS = 400;

@Injectable()
export class CellsPlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scope: CellsScopeService,
    private readonly common: CellsCommonService,
  ) {}

  private window(q: CalendarQueryDto) {
    const from = q.from ?? addDays(todayBr(), -7);
    const to = q.to ?? addDays(from, 97);
    if (from > to) throw new BadRequestException('A data inicial não pode ser maior que a final.');
    if (toDay(to).getTime() - toDay(from).getTime() > MAX_WINDOW_DAYS * 86_400_000) {
      throw new BadRequestException(`Escolha um período de até ${MAX_WINDOW_DAYS} dias.`);
    }
    return { from, to };
  }

  private async assertActive(user: AuthUser, cellId: string) {
    const { cell, scope } = await this.scope.assertCell(user, cellId);
    if (cell.status !== CellStatus.ACTIVE) throw new ConflictException('A célula está encerrada.');
    return { cell, scope };
  }

  // ----- eventos de planejamento -----

  private eventView(e: {
    id: string; cellId: string; type: CellPlanningEventType; title: string; description: string | null; allDay: boolean;
    startDate: Date; endDate: Date | null; startTime: string | null; endTime: string | null;
  }) {
    return {
      id: e.id,
      cellId: e.cellId,
      type: e.type,
      title: e.title,
      description: e.description,
      allDay: e.allDay,
      startDate: dayStr(e.startDate) as string,
      endDate: dayStr(e.endDate),
      startTime: e.startTime,
      endTime: e.endTime,
    };
  }

  private eventData(dto: SavePlanningEventDto) {
    toDay(dto.startDate);
    let endDate = dto.endDate ?? null;
    if (endDate) {
      toDay(endDate);
      if (endDate < dto.startDate) throw new BadRequestException('A data final não pode ser anterior à inicial.');
      if (endDate === dto.startDate) endDate = null;
    }
    const allDay = !!dto.allDay;
    let startTime: string | null = null;
    let endTime: string | null = null;
    if (!allDay) {
      startTime = dto.startTime ?? '09:00';
      endTime = dto.endTime ?? null;
      if (!endTime || (!endDate && endTime <= startTime)) {
        // No mesmo dia o fim precisa ser depois do início: sem fim válido, usa início + 1 hora.
        const [h, m] = startTime.split(':').map(Number);
        endTime = h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
    }
    return {
      type: dto.type ?? CellPlanningEventType.COMMUNION,
      title: dto.title,
      description: dto.description ?? null,
      allDay,
      startDate: toDay(dto.startDate),
      endDate: endDate ? toDay(endDate) : null,
      startTime,
      endTime,
    };
  }

  async listEvents(user: AuthUser, cellId: string, q: CalendarQueryDto) {
    await this.scope.assertCell(user, cellId);
    const { from, to } = this.window(q);
    const rows = await this.prisma.cellPlanningEvent.findMany({
      where: { tenantId: user.tenantId, cellId, startDate: { lte: toDay(to) }, OR: [{ endDate: null, startDate: { gte: toDay(from) } }, { endDate: { gte: toDay(from) } }] },
      orderBy: [{ startDate: 'asc' }, { startTime: 'asc' }],
      take: 500,
    });
    return { items: rows.map((r) => this.eventView(r)) };
  }

  async createEvent(user: AuthUser, cellId: string, dto: SavePlanningEventDto) {
    await this.assertActive(user, cellId);
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.cellPlanningEvent.create({
        data: { ...this.eventData(dto), tenantId: user.tenantId, cellId, createdById: user.userId },
      });
      await this.audit.record(
        { tenantId: user.tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellPlanningEvent', entityId: r.id, action: 'CREATE', after: { cellId, title: r.title, startDate: dto.startDate } },
        tx,
      );
      return r;
    });
    return this.eventView(row);
  }

  async updateEvent(user: AuthUser, cellId: string, eventId: string, dto: SavePlanningEventDto) {
    await this.scope.assertCell(user, cellId);
    const cur = await this.prisma.cellPlanningEvent.findFirst({ where: { id: eventId, cellId, tenantId: user.tenantId } });
    if (!cur) throw new NotFoundException('Evento não encontrado.');
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.cellPlanningEvent.update({ where: { id: eventId }, data: this.eventData(dto) });
      await this.audit.record(
        { tenantId: user.tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellPlanningEvent', entityId: eventId, action: 'UPDATE', before: { title: cur.title, startDate: dayStr(cur.startDate) }, after: { title: r.title, startDate: dto.startDate } },
        tx,
      );
      return r;
    });
    return this.eventView(row);
  }

  async removeEvent(user: AuthUser, cellId: string, eventId: string) {
    await this.scope.assertCell(user, cellId);
    const cur = await this.prisma.cellPlanningEvent.findFirst({ where: { id: eventId, cellId, tenantId: user.tenantId } });
    if (!cur) throw new NotFoundException('Evento não encontrado.');
    await this.prisma.$transaction(async (tx) => {
      await tx.cellPlanningEvent.delete({ where: { id: eventId } });
      await this.audit.record(
        { tenantId: user.tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellPlanningEvent', entityId: eventId, action: 'DELETE', before: { cellId, title: cur.title, startDate: dayStr(cur.startDate) } },
        tx,
      );
    });
    return { ok: true };
  }

  // ----- recesso -----

  private recessView(r: { id: string; cellId: string | null; startDate: Date; endDate: Date; reason: string | null }) {
    return { id: r.id, cellId: r.cellId, startDate: dayStr(r.startDate) as string, endDate: dayStr(r.endDate) as string, reason: r.reason };
  }

  private recessData(dto: SaveRecessDto) {
    toDay(dto.startDate);
    toDay(dto.endDate);
    if (dto.endDate < dto.startDate) throw new BadRequestException('O fim do recesso não pode ser antes do início.');
    return { startDate: toDay(dto.startDate), endDate: toDay(dto.endDate), reason: dto.reason ?? null };
  }

  async listRecesses(user: AuthUser, cellId: string | null) {
    if (cellId) await this.scope.assertCell(user, cellId);
    const rows = await this.prisma.cellRecess.findMany({
      where: { tenantId: user.tenantId, cellId },
      orderBy: { startDate: 'desc' },
      take: 200,
    });
    return { items: rows.map((r) => this.recessView(r)) };
  }

  async createRecess(user: AuthUser, cellId: string | null, dto: SaveRecessDto) {
    if (cellId) await this.assertActive(user, cellId);
    else this.scope.assertManager(await this.scope.of(user));
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.cellRecess.create({ data: { ...this.recessData(dto), tenantId: user.tenantId, cellId } });
      await this.audit.record(
        { tenantId: user.tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellRecess', entityId: r.id, action: 'CREATE', after: { cellId, start: dto.startDate, end: dto.endDate } },
        tx,
      );
      return r;
    });
    return this.recessView(row);
  }

  async removeRecess(user: AuthUser, cellId: string | null, recessId: string) {
    if (cellId) await this.scope.assertCell(user, cellId);
    else this.scope.assertManager(await this.scope.of(user));
    const cur = await this.prisma.cellRecess.findFirst({ where: { id: recessId, tenantId: user.tenantId, cellId } });
    if (!cur) throw new NotFoundException('Recesso não encontrado.');
    await this.prisma.$transaction(async (tx) => {
      await tx.cellRecess.delete({ where: { id: recessId } });
      await this.audit.record(
        { tenantId: user.tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellRecess', entityId: recessId, action: 'DELETE', before: { cellId, start: dayStr(cur.startDate), end: dayStr(cur.endDate) } },
        tx,
      );
    });
    return { ok: true };
  }

  // ----- papéis -----

  private async rosterSorted(tenantId: string, cellId: string) {
    const [parts, leaders] = await Promise.all([
      this.prisma.cellParticipant.findMany({ where: { tenantId, cellId, leftAt: null }, select: { memberId: true } }),
      this.prisma.cellLeader.findMany({ where: { tenantId, cellId }, select: { memberId: true } }),
    ]);
    const ids = [...new Set([...leaders.map((l) => l.memberId), ...parts.map((p) => p.memberId)])];
    const map = await this.common.memberMap(tenantId, ids);
    return ids
      .map((id) => map.get(id))
      .filter((m): m is NonNullable<typeof m> => !!m)
      .map((m) => ({ memberId: m.id, name: m.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async getRoles(user: AuthUser, cellId: string) {
    const { cell } = await this.scope.assertCell(user, cellId);
    const [rows, roster] = await Promise.all([
      this.prisma.cellRoleAssignment.findMany({ where: { tenantId: user.tenantId, cellId } }),
      this.rosterSorted(user.tenantId, cellId),
    ]);
    const by = new Map(rows.map((r) => [r.role, r.memberId]));
    const names = new Map(roster.map((r) => [r.memberId, r.name]));
    const missing = await this.common.memberMap(user.tenantId, rows.map((r) => r.memberId).filter((id) => !names.has(id)));
    return {
      rotate: cell.rolesRotate,
      roster,
      items: ROLE_ORDER.map((role) => {
        const memberId = by.get(role) ?? null;
        return { role, label: ROLE_LABEL[role], memberId, name: memberId ? (names.get(memberId) ?? missing.get(memberId)?.name ?? 'Pessoa removida') : null };
      }),
    };
  }

  async putRoles(user: AuthUser, cellId: string, dto: PutRolesDto) {
    const { cell } = await this.assertActive(user, cellId);
    const tenantId = user.tenantId;
    const roster = new Set((await this.rosterSorted(tenantId, cellId)).map((r) => r.memberId));
    const wanted = new Map<CellRoleKey, string | null>();
    for (const it of dto.items) {
      if (wanted.has(it.role)) throw new BadRequestException('Cada função só pode ter uma pessoa.');
      if (it.memberId && !roster.has(it.memberId)) throw new BadRequestException('Escolha pessoas que participam ou lideram a célula.');
      wanted.set(it.role, it.memberId ?? null);
    }
    await this.prisma.$transaction(async (tx) => {
      for (const [role, memberId] of wanted) {
        if (!memberId) await tx.cellRoleAssignment.deleteMany({ where: { cellId, role } });
        else
          await tx.cellRoleAssignment.upsert({
            where: { cellId_role: { cellId, role } },
            create: { tenantId, cellId, role, memberId },
            update: { memberId },
          });
      }
      if (dto.rotate !== undefined && dto.rotate !== cell.rolesRotate) await tx.cell.update({ where: { id: cellId }, data: { rolesRotate: dto.rotate } });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'Cell', entityId: cellId, action: 'UPDATE', meta: { fields: ['roles'] }, after: Object.fromEntries(wanted) },
        tx,
      );
    });
    return this.getRoles(user, cellId);
  }

  /** Passa cada função para a próxima pessoa da lista (ordem alfabética, em círculo). */
  async rotateRoles(tenantId: string, cellId: string, actorId: string | null) {
    const [rows, roster] = await Promise.all([
      this.prisma.cellRoleAssignment.findMany({ where: { tenantId, cellId } }),
      this.rosterSorted(tenantId, cellId),
    ]);
    if (!rows.length || roster.length < 2) return false;
    await this.prisma.$transaction(async (tx) => {
      for (const r of rows) {
        const idx = roster.findIndex((p) => p.memberId === r.memberId);
        const next = roster[(idx + 1) % roster.length];
        await tx.cellRoleAssignment.update({ where: { id: r.id }, data: { memberId: next.memberId } });
      }
      await this.audit.record(
        { tenantId, actor: actorId ? { id: actorId } : null, module: MODULE, entityType: 'Cell', entityId: cellId, action: 'UPDATE', meta: { fields: ['roles'], rotated: true } },
        tx,
      );
    });
    return true;
  }

  async rotateNow(user: AuthUser, cellId: string) {
    await this.assertActive(user, cellId);
    await this.rotateRoles(user.tenantId, cellId, user.userId);
    return this.getRoles(user, cellId);
  }

  // ----- submetas -----

  async getGoals(user: AuthUser, cellId: string) {
    const { cell } = await this.scope.assertCell(user, cellId);
    const tenantId = user.tenantId;
    const [trainees, participants] = await Promise.all([
      this.prisma.cellTrainee.findMany({ where: { tenantId, cellId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.cellParticipant.count({ where: { tenantId, cellId, leftAt: null } }),
    ]);
    const roster = await this.rosterSorted(tenantId, cellId);
    const map = await this.common.memberMap(tenantId, [...trainees.map((t) => t.memberId), cell.newHostMemberId]);
    const hostName = cell.newHostMemberId ? (map.get(cell.newHostMemberId)?.name ?? null) : null;
    return {
      multiplicationDate: dayStr(cell.multiplicationDate),
      goalParticipants: cell.goalParticipants,
      participantsCount: participants,
      newHost: cell.newHostMemberId ? { memberId: cell.newHostMemberId, name: hostName } : null,
      trainees: trainees.map((t) => ({ memberId: t.memberId, name: map.get(t.memberId)?.name ?? 'Pessoa removida' })),
      roster,
      editable: cell.status === CellStatus.ACTIVE,
    };
  }

  async putGoals(user: AuthUser, cellId: string, dto: SaveGoalsDto) {
    const { cell } = await this.assertActive(user, cellId);
    const tenantId = user.tenantId;
    await this.common.assertMembers(tenantId, [dto.newHostMemberId, ...(dto.traineeMemberIds ?? [])]);
    if (dto.multiplicationDate) toDay(dto.multiplicationDate);
    const data: Record<string, unknown> = {};
    if (dto.multiplicationDate !== undefined) data.multiplicationDate = dto.multiplicationDate ? toDay(dto.multiplicationDate) : null;
    if (dto.goalParticipants !== undefined) data.goalParticipants = dto.goalParticipants;
    if (dto.newHostMemberId !== undefined) data.newHostMemberId = dto.newHostMemberId;
    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length) await tx.cell.update({ where: { id: cellId }, data });
      if (dto.traineeMemberIds) {
        const ids = [...new Set(dto.traineeMemberIds)];
        await tx.cellTrainee.deleteMany({ where: { cellId, memberId: { notIn: ids } } });
        const have = new Set((await tx.cellTrainee.findMany({ where: { cellId }, select: { memberId: true } })).map((t) => t.memberId));
        const add = ids.filter((id) => !have.has(id));
        if (add.length) await tx.cellTrainee.createMany({ data: add.map((memberId) => ({ tenantId, cellId, memberId })) });
      }
      await this.audit.record(
        {
          tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'Cell', entityId: cellId, action: 'UPDATE', meta: { fields: ['goals'] },
          before: { multiplicationDate: dayStr(cell.multiplicationDate), goalParticipants: cell.goalParticipants },
          after: { multiplicationDate: dto.multiplicationDate, goalParticipants: dto.goalParticipants, trainees: dto.traineeMemberIds?.length },
        },
        tx,
      );
    });
    return this.getGoals(user, cellId);
  }

  // ----- multiplicação -----

  async multiply(user: AuthUser, cellId: string, dto: MultiplyCellDto) {
    const tenantId = user.tenantId;
    const { cell, scope } = await this.assertActive(user, cellId);
    this.scope.assertManager(scope);
    if (!cell.multiplicationDate) {
      throw new BadRequestException('É preciso definir a data de multiplicação nas submetas antes de multiplicar.');
    }
    const assistants = [...new Set(dto.assistantMemberIds ?? [])].filter((id) => id !== dto.leaderMemberId);
    const chosen = [...new Set(dto.participantMemberIds)];
    await this.common.assertMembers(tenantId, [dto.leaderMemberId, ...assistants, ...chosen]);
    const current = await this.prisma.cellParticipant.findMany({ where: { tenantId, cellId, leftAt: null } });
    const currentIds = new Set(current.map((p) => p.memberId));
    if (chosen.some((id) => !currentIds.has(id))) throw new BadRequestException('Há pessoas escolhidas que não participam mais da célula.');
    const leaderIds = new Set([dto.leaderMemberId, ...assistants]);
    const today = todayBr();
    const newId = await this.prisma.$transaction(async (tx) => {
      const child = await tx.cell.create({
        data: {
          tenantId,
          name: dto.name,
          kind: cell.kind,
          nodeId: cell.nodeId,
          branchId: cell.branchId,
          originCellId: cell.id,
          frequency: cell.frequency,
          weekday: dto.weekday !== undefined ? dto.weekday : cell.weekday,
          startsAt: dto.startsAt !== undefined ? dto.startsAt : cell.startsAt,
          endsAt: dto.endsAt !== undefined ? dto.endsAt : cell.endsAt,
          district: dto.district ?? null,
          city: dto.city ?? cell.city,
          state: cell.state,
          createdById: user.userId,
          leaders: {
            create: [
              { tenantId, memberId: dto.leaderMemberId, role: CellLeaderRole.LEADER },
              ...assistants.map((memberId) => ({ tenantId, memberId, role: CellLeaderRole.ASSISTANT })),
            ],
          },
        },
      });
      const moving = chosen.filter((id) => !leaderIds.has(id));
      if (moving.length) {
        await tx.cellParticipant.createMany({ data: moving.map((memberId) => ({ tenantId, cellId: child.id, memberId, joinedAt: toDay(today) })) });
      }
      if (chosen.length) {
        await tx.cellParticipant.updateMany({
          where: { cellId, memberId: { in: chosen }, leftAt: null },
          data: { leftAt: toDay(today), leftReason: `Multiplicação: ${dto.name}` },
        });
      }
      await tx.cell.update({
        where: { id: cellId },
        data: {
          multipliedAt: new Date(),
          multiplicationDate: null,
          newHostMemberId: null,
          ...(dto.endMother ? { status: CellStatus.MULTIPLIED, closedAt: new Date(), closedReason: 'Multiplicada' } : {}),
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'Cell', entityId: cellId, action: 'UPDATE', meta: { fields: ['multiplication'], childId: child.id }, after: { child: dto.name, moved: chosen.length, endMother: !!dto.endMother } },
        tx,
      );
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'Cell', entityId: child.id, action: 'CREATE', after: { name: child.name, originCellId: cellId } },
        tx,
      );
      return child.id;
    });
    return { id: newId, name: dto.name, moved: chosen.length };
  }

  // ----- calendário -----

  private meetingDates(
    cell: { weekday: number | null; frequency: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY'; createdAt: Date },
    from: string,
    to: string,
  ): string[] {
    if (cell.weekday === null) return [];
    const out: string[] = [];
    const diff = (cell.weekday - weekdayOf(from) + 7) % 7;
    const anchor = dayStr(cell.createdAt) as string;
    const anchorWeek = Math.floor(toDay(addDays(anchor, -((weekdayOf(anchor) + 6) % 7))).getTime() / (7 * 86_400_000));
    for (let d = addDays(from, diff); d <= to; d = addDays(d, 7)) {
      if (cell.frequency === 'WEEKLY') out.push(d);
      else if (cell.frequency === 'BIWEEKLY') {
        const week = Math.floor(toDay(addDays(d, -((weekdayOf(d) + 6) % 7))).getTime() / (7 * 86_400_000));
        if ((week - anchorWeek) % 2 === 0) out.push(d);
      } else if (Number(d.slice(8, 10)) <= 7) out.push(d);
    }
    return out;
  }

  private inRecess(date: string, recesses: Array<{ start: string; end: string }>) {
    return recesses.some((r) => r.start <= date && date <= r.end);
  }

  async calendar(user: AuthUser, cellId: string, q: CalendarQueryDto) {
    const { cell } = await this.scope.assertCell(user, cellId);
    const tenantId = user.tenantId;
    const { from, to } = this.window(q);
    const [events, recesses, meetings, parts] = await Promise.all([
      this.prisma.cellPlanningEvent.findMany({
        where: { tenantId, cellId, startDate: { lte: toDay(to) }, OR: [{ endDate: null, startDate: { gte: toDay(from) } }, { endDate: { gte: toDay(from) } }] },
        take: 500,
      }),
      this.prisma.cellRecess.findMany({
        where: { tenantId, OR: [{ cellId }, { cellId: null }], startDate: { lte: toDay(to) }, endDate: { gte: toDay(from) } },
      }),
      this.prisma.cellMeeting.findMany({ where: { tenantId, cellId, date: { gte: toDay(from), lte: toDay(to) } }, select: { id: true, date: true, canceled: true } }),
      this.prisma.cellParticipant.findMany({ where: { tenantId, cellId, leftAt: null }, select: { memberId: true } }),
    ]);
    const items: CalendarItem[] = [];
    const base = { cellId, cellName: cell.name, allDay: true, startTime: null, endTime: null, type: null };
    for (const e of events) {
      items.push({
        id: e.id, kind: 'PLANNING', title: e.title, startDate: dayStr(e.startDate) as string, endDate: dayStr(e.endDate ?? e.startDate) as string,
        allDay: e.allDay, startTime: e.startTime, endTime: e.endTime, type: e.type, cellId, cellName: cell.name, description: e.description,
      });
    }
    const rs = recesses.map((r) => ({ start: dayStr(r.startDate) as string, end: dayStr(r.endDate) as string }));
    for (const r of recesses) {
      items.push({
        ...base, id: r.id, kind: r.cellId ? 'RECESS' : 'GENERAL_RECESS', title: r.cellId ? 'Recesso da célula' : 'Recesso geral da igreja',
        startDate: dayStr(r.startDate) as string, endDate: dayStr(r.endDate) as string, description: r.reason,
      });
    }
    if (cell.status === CellStatus.ACTIVE) {
      const held = new Map(meetings.map((m) => [dayStr(m.date) as string, m]));
      for (const d of this.meetingDates(cell, from, to)) {
        const m = held.get(d);
        if (!m && this.inRecess(d, rs)) continue;
        items.push({
          ...base, id: `m-${d}`, kind: 'MEETING', title: cell.name, startDate: d, endDate: d, allDay: !cell.startsAt,
          startTime: cell.startsAt, endTime: cell.endsAt, meetingId: m?.id ?? null, canceled: m?.canceled ?? false,
        });
      }
    }
    if (cell.multiplicationDate) {
      const d = dayStr(cell.multiplicationDate) as string;
      if (d >= from && d <= to) items.push({ ...base, id: `x-${cell.id}`, kind: 'MULTIPLICATION', title: 'Multiplicação planejada', startDate: d, endDate: d });
    }
    const people = await this.common.memberMap(tenantId, parts.map((p) => p.memberId));
    for (const p of people.values()) {
      if (!p.birthDate) continue;
      for (const year of new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])) {
        let md = p.birthDate.slice(5);
        if (md === '02-29' && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) md = '02-28';
        const d = `${year}-${md}`;
        if (d >= from && d <= to) items.push({ ...base, id: `b-${p.id}-${year}`, kind: 'BIRTHDAY', title: `Aniversário: ${p.name}`, startDate: d, endDate: d });
      }
    }
    items.sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    return { from, to, items };
  }

  /** Calendário geral: planejamentos, recessos e multiplicações das células do escopo (ou de um nó e descendentes). */
  async generalCalendar(user: AuthUser, q: CalendarQueryDto) {
    const tenantId = user.tenantId;
    const sc = await this.scope.of(user);
    const { from, to } = this.window(q);
    let cellFilter: string[] | null = sc.all ? null : sc.ledCellIds;
    if (q.nodeId) {
      const ids = await this.nodeSubtree(tenantId, q.nodeId);
      const inNode = (await this.prisma.cell.findMany({ where: { tenantId, nodeId: { in: ids } }, select: { id: true } })).map((c) => c.id);
      cellFilter = cellFilter ? inNode.filter((id) => cellFilter!.includes(id)) : inNode;
    }
    const cellWhere = cellFilter ? { cellId: { in: cellFilter } } : {};
    const [events, recesses, multiplying] = await Promise.all([
      this.prisma.cellPlanningEvent.findMany({
        where: { tenantId, ...cellWhere, startDate: { lte: toDay(to) }, OR: [{ endDate: null, startDate: { gte: toDay(from) } }, { endDate: { gte: toDay(from) } }] },
        include: { cell: { select: { name: true } } },
        take: 800,
      }),
      this.prisma.cellRecess.findMany({
        where: { tenantId, OR: [{ cellId: null }, ...(cellFilter ? [{ cellId: { in: cellFilter } }] : [{ cellId: { not: null } }])], startDate: { lte: toDay(to) }, endDate: { gte: toDay(from) } },
        include: { cell: { select: { name: true } } },
        take: 400,
      }),
      this.prisma.cell.findMany({
        where: { tenantId, status: CellStatus.ACTIVE, multiplicationDate: { gte: toDay(from), lte: toDay(to) }, ...(cellFilter ? { id: { in: cellFilter } } : {}) },
        select: { id: true, name: true, multiplicationDate: true },
      }),
    ]);
    const items: CalendarItem[] = [];
    for (const e of events) {
      items.push({
        id: e.id, kind: 'PLANNING', title: e.title, startDate: dayStr(e.startDate) as string, endDate: dayStr(e.endDate ?? e.startDate) as string,
        allDay: e.allDay, startTime: e.startTime, endTime: e.endTime, type: e.type, cellId: e.cellId, cellName: e.cell.name, description: e.description,
      });
    }
    for (const r of recesses) {
      items.push({
        id: r.id, kind: r.cellId ? 'RECESS' : 'GENERAL_RECESS', title: r.cellId ? `Recesso: ${r.cell?.name ?? 'célula'}` : 'Recesso geral da igreja',
        startDate: dayStr(r.startDate) as string, endDate: dayStr(r.endDate) as string, allDay: true, startTime: null, endTime: null, type: null,
        cellId: r.cellId, cellName: r.cell?.name ?? null, description: r.reason,
      });
    }
    for (const c of multiplying) {
      const d = dayStr(c.multiplicationDate) as string;
      items.push({ id: `x-${c.id}`, kind: 'MULTIPLICATION', title: `Multiplicação: ${c.name}`, startDate: d, endDate: d, allDay: true, startTime: null, endTime: null, type: null, cellId: c.id, cellName: c.name });
    }
    items.sort((a, b) => a.startDate.localeCompare(b.startDate));
    return { from, to, canManage: sc.all, items };
  }

  /** Ids do nó e de todos os descendentes. */
  async nodeSubtree(tenantId: string, nodeId: string): Promise<string[]> {
    const nodes = await this.prisma.cellNode.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
    if (!nodes.some((n) => n.id === nodeId)) throw new NotFoundException('Supervisão ou rede não encontrada.');
    const out = [nodeId];
    for (let i = 0; i < out.length; i++) for (const n of nodes) if (n.parentId === out[i] && !out.includes(n.id)) out.push(n.id);
    return out;
  }
}
