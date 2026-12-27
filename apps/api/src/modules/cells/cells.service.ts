import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CellLeaderRole, CellStatus, Prisma } from '@prisma/client';
import { pageArgs, toPaged } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth-user';
import { CellsCommonService } from './cells-common.service';
import { CellScope, CellsScopeService } from './cells-scope.service';
import { CellsStructureService } from './cells-structure.service';
import { Actor, MODULE, addDays, dayStr, overdueInfo, todayBr, toDay } from './cells.shared';
import {
  AddParticipantsDto,
  CellFieldsDto,
  CloseCellDto,
  CreateCellDto,
  LeaderItemDto,
  LeaveParticipantDto,
  ListCellsQueryDto,
  UpdateCellDto,
} from './dto/cells.dto';

type CellRow = Prisma.CellGetPayload<{ include: { leaders: true } }>;

const MANAGER_ONLY: Array<keyof CellFieldsDto> = ['nodeId', 'branchId', 'originCellId'];

@Injectable()
export class CellsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scope: CellsScopeService,
    private readonly common: CellsCommonService,
    private readonly structure: CellsStructureService,
  ) {}

  // ----- apoio -----

  /** Última reunião e recessos por célula, para calcular atraso. */
  private async timing(tenantId: string, cells: CellRow[]) {
    if (!cells.length) return new Map<string, { expectedDate: string | null; overdue: boolean; lastMeetingDate: string | null }>();
    const ids = cells.map((c) => c.id);
    const [reports, last, recesses] = await Promise.all([
      this.prisma.cellMeeting.groupBy({
        by: ['cellId'],
        where: { tenantId, cellId: { in: ids } },
        _max: { date: true },
      }),
      this.prisma.cellMeeting.groupBy({
        by: ['cellId'],
        where: { tenantId, cellId: { in: ids }, canceled: false },
        _max: { date: true },
      }),
      this.prisma.cellRecess.findMany({
        where: { tenantId, OR: [{ cellId: null }, { cellId: { in: ids } }], endDate: { gte: toDay(addDays(todayBr(), -45)) } },
      }),
    ]);
    // "Não houve reunião" também é relatório entregue: cobre o atraso, mas não conta como reunião.
    const reportBy = new Map(reports.map((l) => [l.cellId, dayStr(l._max.date)]));
    const lastBy = new Map(last.map((l) => [l.cellId, dayStr(l._max.date)]));
    const out = new Map<string, { expectedDate: string | null; overdue: boolean; lastMeetingDate: string | null }>();
    for (const c of cells) {
      const rs = recesses
        .filter((r) => r.cellId === null || r.cellId === c.id)
        .map((r) => ({ start: dayStr(r.startDate) as string, end: dayStr(r.endDate) as string }));
      const lastMeetingDate = lastBy.get(c.id) ?? null;
      const info = c.status === CellStatus.ACTIVE
        ? overdueInfo(c, reportBy.get(c.id) ?? null, rs)
        : { expectedDate: null, overdue: false };
      out.set(c.id, { ...info, lastMeetingDate });
    }
    return out;
  }

  private async nodePaths(tenantId: string) {
    const nodes = await this.prisma.cellNode.findMany({ where: { tenantId }, select: { id: true, name: true, parentId: true } });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const path = (id: string | null): string[] => {
      const out: string[] = [];
      let cur = id ? byId.get(id) : undefined;
      for (let i = 0; cur && i < 10; i++) {
        out.unshift(cur.name);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      return out;
    };
    return path;
  }

  private summary(
    c: CellRow,
    members: Map<string, { name: string }>,
    timing: { expectedDate: string | null; overdue: boolean; lastMeetingDate: string | null } | undefined,
    path: string[],
    participants: number,
  ) {
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      status: c.status,
      weekday: c.weekday,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      frequency: c.frequency,
      isOnline: c.isOnline,
      nodeId: c.nodeId,
      nodePath: path,
      branchId: c.branchId,
      city: c.city,
      district: c.district,
      participantsCount: participants,
      leaders: c.leaders
        .sort((a, b) => (a.role === b.role ? 0 : a.role === CellLeaderRole.LEADER ? -1 : 1))
        .map((l) => ({ memberId: l.memberId, role: l.role, name: members.get(l.memberId)?.name ?? 'Pessoa removida' })),
      expectedDate: timing?.expectedDate ?? null,
      overdue: timing?.overdue ?? false,
      lastMeetingDate: timing?.lastMeetingDate ?? null,
    };
  }

  private async participantCounts(tenantId: string, ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await this.prisma.cellParticipant.groupBy({
      by: ['cellId'],
      where: { tenantId, cellId: { in: ids }, leftAt: null },
      _count: true,
    });
    return new Map(rows.map((r) => [r.cellId, r._count]));
  }

  private async summaries(tenantId: string, cells: CellRow[]) {
    const [members, timing, path, counts] = await Promise.all([
      this.common.memberMap(tenantId, cells.flatMap((c) => c.leaders.map((l) => l.memberId))),
      this.timing(tenantId, cells),
      this.nodePaths(tenantId),
      this.participantCounts(tenantId, cells.map((c) => c.id)),
    ]);
    return cells.map((c) => this.summary(c, members, timing.get(c.id), path(c.nodeId), counts.get(c.id) ?? 0));
  }

  // ----- lista / minha célula -----

  async list(user: AuthUser, q: ListCellsQueryDto) {
    const tenantId = user.tenantId;
    const sc = await this.scope.of(user);
    const and: Prisma.CellWhereInput[] = [];
    if (!sc.all) and.push({ id: { in: sc.ledCellIds } });
    if (q.q) {
      const leaderIds = (
        await this.prisma.member.findMany({
          where: { tenantId, OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { socialName: { contains: q.q, mode: 'insensitive' } }] },
          select: { id: true },
          take: 100,
        })
      ).map((m) => m.id);
      and.push({
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { district: { contains: q.q, mode: 'insensitive' } },
          { city: { contains: q.q, mode: 'insensitive' } },
          { leaders: { some: { memberId: { in: leaderIds } } } },
        ],
      });
    }
    if (q.nodeId) and.push({ nodeId: { in: await this.structure.descendantIds(tenantId, q.nodeId) } });
    if (q.supervisorId) {
      const owned = await this.prisma.cellNodeLeader.findMany({
        where: { tenantId, memberId: q.supervisorId },
        select: { nodeId: true },
      });
      const nodeIds = new Set<string>();
      for (const o of owned) for (const id of await this.structure.descendantIds(tenantId, o.nodeId)) nodeIds.add(id);
      and.push({ nodeId: { in: [...nodeIds] } });
    }
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.weekday !== undefined) and.push({ weekday: q.weekday });
    and.push({ status: (q.status as CellStatus) ?? CellStatus.ACTIVE });
    const where: Prisma.CellWhereInput = { tenantId, AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.cell.findMany({ where, include: { leaders: true }, orderBy: [{ [q.sort === 'status' ? 'status' : 'name']: q.order ?? 'asc' }, { name: 'asc' }], ...pageArgs(q) }),
      this.prisma.cell.count({ where }),
    ]);
    return toPaged(await this.summaries(tenantId, rows), total, q);
  }

  async mine(user: AuthUser) {
    const tenantId = user.tenantId;
    const sc = await this.scope.of(user);
    if (!sc.memberId) return { linked: false, items: [] };
    const rows = await this.prisma.cell.findMany({
      where: { tenantId, status: CellStatus.ACTIVE, leaders: { some: { memberId: sc.memberId } } },
      include: { leaders: true },
      orderBy: { name: 'asc' },
    });
    const sums = await this.summaries(tenantId, rows);
    const parts = await this.prisma.cellParticipant.findMany({
      where: { tenantId, cellId: { in: rows.map((r) => r.id) }, leftAt: null },
      select: { cellId: true, memberId: true },
    });
    const members = await this.common.memberMap(tenantId, parts.map((p) => p.memberId));
    const items = sums.map((s) => ({
      ...s,
      myRole: rows.find((r) => r.id === s.id)?.leaders.find((l) => l.memberId === sc.memberId)?.role ?? null,
      participants: parts
        .filter((p) => p.cellId === s.id)
        .map((p) => members.get(p.memberId))
        .filter((m): m is NonNullable<typeof m> => !!m)
        .map((m) => ({
          memberId: m.id,
          name: m.name,
          phone: m.phone,
          phoneIsWhatsapp: m.phoneIsWhatsapp,
          birthDate: m.birthDate,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    }));
    return { linked: true, items };
  }

  // ----- detalhe -----

  async detail(user: AuthUser, id: string) {
    const { scope } = await this.scope.assertCell(user, id);
    const tenantId = user.tenantId;
    const row = await this.prisma.cell.findFirstOrThrow({ where: { id, tenantId }, include: { leaders: true } });
    const [sum] = await this.summaries(tenantId, [row]);
    const [origin, branch, host] = await Promise.all([
      row.originCellId ? this.prisma.cell.findFirst({ where: { id: row.originCellId, tenantId }, select: { id: true, name: true } }) : null,
      row.branchId ? this.prisma.churchBranch.findFirst({ where: { id: row.branchId, tenantId }, select: { name: true } }) : null,
      this.common.memberMap(tenantId, [row.newHostMemberId]),
    ]);
    return {
      ...sum,
      description: row.description,
      zipCode: row.zipCode,
      street: row.street,
      streetNumber: row.streetNumber,
      complement: row.complement,
      state: row.state,
      latitude: row.latitude,
      longitude: row.longitude,
      onlineUrl: row.onlineUrl,
      isPublic: row.isPublic,
      publicLeaderContact: row.publicLeaderContact,
      rolesRotate: row.rolesRotate,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedReason: row.closedReason,
      multipliedAt: row.multipliedAt?.toISOString() ?? null,
      originCell: origin,
      branchName: branch?.name ?? null,
      goals: {
        multiplicationDate: dayStr(row.multiplicationDate),
        goalParticipants: row.goalParticipants,
        newHost: row.newHostMemberId ? { memberId: row.newHostMemberId, name: host.get(row.newHostMemberId)?.name ?? null } : null,
      },
      canManage: scope.all,
    };
  }

  // ----- criar / editar -----

  private data(dto: CellFieldsDto): Prisma.CellUncheckedUpdateInput {
    const out: Prisma.CellUncheckedUpdateInput = {};
    const keys: Array<keyof CellFieldsDto> = [
      'name', 'kind', 'description', 'weekday', 'startsAt', 'endsAt', 'frequency', 'zipCode', 'street', 'streetNumber',
      'complement', 'district', 'city', 'latitude', 'longitude', 'isOnline', 'onlineUrl', 'isPublic', 'publicLeaderContact', 'rolesRotate', 'nodeId', 'branchId', 'originCellId',
    ];
    for (const k of keys) if (dto[k] !== undefined) (out as Record<string, unknown>)[k] = dto[k];
    if (dto.state !== undefined) out.state = dto.state ? dto.state.toUpperCase() : null;
    return out;
  }

  private async assertRefs(tenantId: string, dto: CellFieldsDto, selfId?: string) {
    if (dto.nodeId) {
      const n = await this.prisma.cellNode.findFirst({ where: { id: dto.nodeId, tenantId }, select: { id: true } });
      if (!n) throw new BadRequestException('Supervisão ou rede não encontrada.');
    }
    if (dto.originCellId) {
      if (dto.originCellId === selfId) throw new BadRequestException('A célula de origem não pode ser ela mesma.');
      const o = await this.prisma.cell.findFirst({ where: { id: dto.originCellId, tenantId }, select: { id: true } });
      if (!o) throw new BadRequestException('Célula de origem não encontrada.');
    }
    await this.common.assertBranch(tenantId, dto.branchId);
    if (dto.startsAt && dto.endsAt && dto.endsAt === dto.startsAt) {
      throw new BadRequestException('O fim da reunião precisa ser diferente do início.');
    }
  }

  async create(user: AuthUser, dto: CreateCellDto) {
    const tenantId = user.tenantId;
    this.scope.assertManager(await this.scope.of(user));
    if (!dto.name) throw new BadRequestException('Informe o nome da célula.');
    await this.assertRefs(tenantId, dto);
    const leaders = dto.leaders ?? [];
    await this.common.assertMembers(tenantId, leaders.map((l) => l.memberId));
    const actor: Actor = { id: user.userId };
    const id = await this.prisma.$transaction(async (tx) => {
      const c = await tx.cell.create({
        data: {
          ...(this.data(dto) as Prisma.CellUncheckedCreateInput),
          tenantId,
          name: dto.name as string,
          createdById: user.userId,
          leaders: { create: this.uniqueLeaders(leaders).map((l) => ({ tenantId, ...l })) },
        },
      });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Cell', entityId: c.id, action: 'CREATE', after: { name: c.name } },
        tx,
      );
      return c.id;
    });
    return this.detail(user, id);
  }

  private uniqueLeaders(items: LeaderItemDto[]) {
    const map = new Map<string, LeaderItemDto>();
    for (const l of items) {
      const prev = map.get(l.memberId);
      if (!prev || l.role === CellLeaderRole.LEADER) map.set(l.memberId, l);
    }
    return [...map.values()].map((l) => ({ memberId: l.memberId, role: l.role }));
  }

  async update(user: AuthUser, id: string, dto: UpdateCellDto) {
    const tenantId = user.tenantId;
    const { cell, scope } = await this.scope.assertCell(user, id);
    if (!scope.all) for (const k of MANAGER_ONLY) delete dto[k];
    if (dto.name !== undefined && !dto.name) throw new BadRequestException('Informe o nome da célula.');
    await this.assertRefs(tenantId, dto, id);
    const data = this.data(dto);
    await this.prisma.$transaction(async (tx) => {
      await tx.cell.update({ where: { id }, data });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: 'Cell',
          entityId: id,
          action: 'UPDATE',
          before: { name: cell.name, nodeId: cell.nodeId, weekday: cell.weekday },
          meta: { fields: Object.keys(data) },
        },
        tx,
      );
    });
    return this.detail(user, id);
  }

  async setClosed(user: AuthUser, id: string, closed: boolean, dto?: CloseCellDto) {
    const tenantId = user.tenantId;
    const { cell, scope } = await this.scope.assertCell(user, id);
    this.scope.assertManager(scope);
    if (closed && cell.status !== CellStatus.ACTIVE) throw new ConflictException('A célula já está encerrada.');
    if (!closed && cell.status === CellStatus.MULTIPLIED) throw new ConflictException('Célula multiplicada não pode ser reaberta.');
    await this.prisma.$transaction(async (tx) => {
      await tx.cell.update({
        where: { id },
        data: closed
          ? { status: CellStatus.CLOSED, closedAt: new Date(), closedReason: dto?.reason ?? null }
          : { status: CellStatus.ACTIVE, closedAt: null, closedReason: null },
      });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: 'Cell',
          entityId: id,
          action: closed ? 'CLOSE' : 'REOPEN',
          meta: { reason: dto?.reason ?? null },
        },
        tx,
      );
    });
    return this.detail(user, id);
  }

  async replaceLeaders(user: AuthUser, id: string, items: LeaderItemDto[]) {
    const tenantId = user.tenantId;
    const { scope } = await this.scope.assertCell(user, id);
    this.scope.assertManager(scope);
    await this.common.assertMembers(tenantId, items.map((i) => i.memberId));
    const list = this.uniqueLeaders(items);
    await this.prisma.$transaction(async (tx) => {
      await tx.cellLeader.deleteMany({ where: { cellId: id } });
      await tx.cellLeader.createMany({ data: list.map((l) => ({ tenantId, cellId: id, ...l })) });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'Cell', entityId: id, action: 'UPDATE', meta: { leaders: list } },
        tx,
      );
    });
    return this.detail(user, id);
  }

  // ----- participantes -----

  async participants(user: AuthUser, id: string) {
    await this.scope.assertCell(user, id);
    const tenantId = user.tenantId;
    const rows = await this.prisma.cellParticipant.findMany({ where: { tenantId, cellId: id }, orderBy: { joinedAt: 'asc' } });
    const members = await this.common.memberMap(tenantId, rows.map((r) => r.memberId));
    const item = (r: (typeof rows)[number]) => {
      const m = members.get(r.memberId);
      return {
        id: r.id,
        memberId: r.memberId,
        name: m?.name ?? 'Pessoa removida',
        phone: m?.phone ?? null,
        phoneIsWhatsapp: m?.phoneIsWhatsapp ?? false,
        birthDate: m?.birthDate ?? null,
        memberStatus: m?.status ?? null,
        joinedAt: dayStr(r.joinedAt),
        leftAt: dayStr(r.leftAt),
        leftReason: r.leftReason,
      };
    };
    const sort = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR');
    return {
      current: rows.filter((r) => !r.leftAt).map(item).sort(sort),
      previous: rows.filter((r) => r.leftAt).map(item).sort(sort),
    };
  }

  async addParticipants(user: AuthUser, id: string, dto: AddParticipantsDto) {
    const tenantId = user.tenantId;
    const { cell } = await this.scope.assertCell(user, id);
    if (cell.status !== CellStatus.ACTIVE) throw new ConflictException('A célula está encerrada.');
    await this.common.assertMembers(tenantId, dto.memberIds);
    const unique = [...new Set(dto.memberIds)];
    const active = await this.prisma.cellParticipant.findMany({
      where: { tenantId, cellId: id, leftAt: null, memberId: { in: unique } },
      select: { memberId: true },
    });
    const have = new Set(active.map((a) => a.memberId));
    const toAdd = unique.filter((m) => !have.has(m));
    if (!toAdd.length) throw new ConflictException('Estas pessoas já participam da célula.');
    const joinedAt = dto.joinedAt ? toDay(dto.joinedAt) : toDay(todayBr());
    await this.prisma.$transaction(async (tx) => {
      await tx.cellParticipant.createMany({ data: toAdd.map((memberId) => ({ tenantId, cellId: id, memberId, joinedAt })) });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'Cell', entityId: id, action: 'UPDATE', meta: { participantsAdded: toAdd } },
        tx,
      );
    });
    return this.participants(user, id);
  }

  async leaveParticipant(user: AuthUser, id: string, participantId: string, dto: LeaveParticipantDto) {
    const tenantId = user.tenantId;
    await this.scope.assertCell(user, id);
    const p = await this.prisma.cellParticipant.findFirst({ where: { id: participantId, cellId: id, tenantId } });
    if (!p) throw new NotFoundException('Participante não encontrado.');
    if (p.leftAt) throw new ConflictException('Esta pessoa já saiu da célula.');
    const leftAt = toDay(dto.leftAt ?? todayBr());
    if (leftAt < p.joinedAt) throw new BadRequestException('A saída não pode ser antes da entrada na célula.');
    await this.prisma.$transaction(async (tx) => {
      await tx.cellParticipant.update({
        where: { id: participantId },
        data: { leftAt, leftReason: dto.reason ?? null },
      });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: 'Cell',
          entityId: id,
          action: 'UPDATE',
          meta: { participantLeft: p.memberId, reason: dto.reason ?? null },
        },
        tx,
      );
    });
    return this.participants(user, id);
  }

  /** Pessoas que podem constar numa reunião: líderes e participantes atuais ou, com `date`, os que estavam na célula naquele dia. */
  async rosterIds(tenantId: string, cellId: string, date?: string) {
    const when = date ? { joinedAt: { lte: toDay(date) }, OR: [{ leftAt: null }, { leftAt: { gte: toDay(date) } }] } : { leftAt: null };
    const [parts, leaders] = await Promise.all([
      this.prisma.cellParticipant.findMany({ where: { tenantId, cellId, ...when }, select: { memberId: true } }),
      this.prisma.cellLeader.findMany({ where: { tenantId, cellId }, select: { memberId: true } }),
    ]);
    return [...new Set([...parts.map((p) => p.memberId), ...leaders.map((l) => l.memberId)])];
  }
}
