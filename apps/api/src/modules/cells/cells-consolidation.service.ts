import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CellConsolidationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth-user';
import { CellsCommonService } from './cells-common.service';
import { CellScope, CellsScopeService } from './cells-scope.service';
import { MODULE, dayStr, todayBr, toDay } from './cells.shared';
import { ConsolidationNoteDto, ConsolidationQueryDto, CreateConsolidationDto, MoveConsolidationDto } from './dto/cells-extra.dto';

const S = CellConsolidationStatus;
export const STAGES: CellConsolidationStatus[] = [S.DECISION, S.TRIAGE, S.ASSIGNED, S.FOLLOWING, S.COMPLETED, S.INTERRUPTED];

type Row = Prisma.CellConsolidationGetPayload<{ include: { _count: { select: { notes: true } } } }>;

@Injectable()
export class CellsConsolidationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scope: CellsScopeService,
    private readonly common: CellsCommonService,
  ) {}

  /** Itens que o escopo alcança: células que lidera, ou itens em que é o consolidador. */
  private scoped(sc: CellScope): Prisma.CellConsolidationWhereInput {
    if (sc.all) return {};
    return { OR: [{ cellId: { in: sc.ledCellIds } }, ...(sc.memberId ? [{ consolidatorMemberId: sc.memberId }] : [])] };
  }

  private async view(tenantId: string, rows: Row[]) {
    const people = await this.common.memberMap(tenantId, rows.flatMap((r) => [r.memberId, r.consolidatorMemberId, r.supervisorMemberId]));
    const cellIds = [...new Set(rows.map((r) => r.cellId).filter((v): v is string => !!v))];
    const cells = cellIds.length ? await this.prisma.cell.findMany({ where: { tenantId, id: { in: cellIds } }, select: { id: true, name: true } }) : [];
    const cellName = new Map(cells.map((c) => [c.id, c.name]));
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      memberId: r.memberId,
      name: people.get(r.memberId)?.name ?? 'Pessoa removida',
      phone: people.get(r.memberId)?.phone ?? null,
      phoneIsWhatsapp: people.get(r.memberId)?.phoneIsWhatsapp ?? false,
      cellId: r.cellId,
      cellName: r.cellId ? (cellName.get(r.cellId) ?? null) : null,
      meetingId: r.meetingId,
      decisionDate: dayStr(r.decisionDate) as string,
      source: r.source,
      consolidator: r.consolidatorMemberId ? { memberId: r.consolidatorMemberId, name: people.get(r.consolidatorMemberId)?.name ?? 'Pessoa removida' } : null,
      supervisor: r.supervisorMemberId ? { memberId: r.supervisorMemberId, name: people.get(r.supervisorMemberId)?.name ?? 'Pessoa removida' } : null,
      assignedAt: r.assignedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      interruptedReason: r.interruptedReason,
      notesCount: r._count.notes,
    }));
  }

  /** Quadro por estágio. */
  async board(user: AuthUser, q: ConsolidationQueryDto) {
    const tenantId = user.tenantId;
    const sc = await this.scope.of(user);
    const and: Prisma.CellConsolidationWhereInput[] = [this.scoped(sc)];
    if (q.status) and.push({ status: q.status });
    if (q.cellId) and.push({ cellId: q.cellId });
    if (q.consolidatorId) and.push({ consolidatorMemberId: q.consolidatorId });
    if (q.q) {
      const m = await this.prisma.member.findMany({
        where: { tenantId, OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { socialName: { contains: q.q, mode: 'insensitive' } }] },
        select: { id: true },
        take: 200,
      });
      and.push({ memberId: { in: m.map((x) => x.id) } });
    }
    const rows = await this.prisma.cellConsolidation.findMany({
      where: { tenantId, AND: and },
      include: { _count: { select: { notes: true } } },
      orderBy: [{ decisionDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const items = await this.view(tenantId, rows);
    const counts = Object.fromEntries(STAGES.map((s) => [s, items.filter((i) => i.status === s).length]));
    return { stages: STAGES, counts, items, canManage: sc.all };
  }

  async detail(user: AuthUser, id: string) {
    const row = await this.rowOrThrow(user, id);
    const [item] = await this.view(user.tenantId, [row]);
    const notes = await this.prisma.cellConsolidationNote.findMany({ where: { consolidationId: id }, orderBy: { createdAt: 'desc' }, take: 200 });
    const admins = await this.prisma.adminUser.findMany({
      where: { tenantId: user.tenantId, id: { in: [...new Set(notes.map((n) => n.createdById).filter((v): v is string => !!v))] } },
      select: { id: true, name: true },
    });
    const adminName = new Map(admins.map((a) => [a.id, a.name]));
    return {
      ...item,
      notes: notes.map((n) => ({ id: n.id, text: n.text, createdAt: n.createdAt.toISOString(), author: n.createdById ? (adminName.get(n.createdById) ?? null) : null })),
    };
  }

  private async rowOrThrow(user: AuthUser, id: string) {
    const sc = await this.scope.of(user);
    const row = await this.prisma.cellConsolidation.findFirst({
      where: { id, tenantId: user.tenantId, AND: [this.scoped(sc)] },
      include: { _count: { select: { notes: true } } },
    });
    if (!row) throw new NotFoundException('Item de consolidação não encontrado.');
    return row;
  }

  /** Itens a partir de uma reunião (decisões por Cristo). Idempotente por (reunião, pessoa). */
  async fromMeeting(
    tx: Prisma.TransactionClient,
    tenantId: string,
    meeting: { id: string; cellId: string; date: string },
    memberIds: string[],
    actorId: string | null,
  ) {
    const unique = [...new Set(memberIds)];
    if (!unique.length) return 0;
    const have = new Set(
      (await tx.cellConsolidation.findMany({ where: { tenantId, meetingId: meeting.id, memberId: { in: unique } }, select: { memberId: true } })).map((h) => h.memberId),
    );
    const add = unique.filter((id) => !have.has(id));
    for (const memberId of add) {
      const c = await tx.cellConsolidation.create({
        data: { tenantId, memberId, cellId: meeting.cellId, meetingId: meeting.id, decisionDate: toDay(meeting.date), source: 'Célula', createdById: actorId },
      });
      await this.audit.record(
        { tenantId, actor: actorId ? { id: actorId } : null, module: MODULE, entityType: 'CellConsolidation', entityId: c.id, action: 'CREATE', after: { memberId, cellId: meeting.cellId } },
        tx,
      );
    }
    return add.length;
  }

  /** Reunião excluída: some quem ainda não tinha sido tocado (estágio "decisão"). */
  async dropFromMeeting(tx: Prisma.TransactionClient, tenantId: string, meetingId: string) {
    await tx.cellConsolidation.deleteMany({ where: { tenantId, meetingId, status: S.DECISION } });
    await tx.cellConsolidation.updateMany({ where: { tenantId, meetingId }, data: { meetingId: null } });
  }

  async create(user: AuthUser, dto: CreateConsolidationDto) {
    const tenantId = user.tenantId;
    const sc = await this.scope.of(user);
    if (dto.cellId) await this.scope.assertCell(user, dto.cellId, sc);
    else this.scope.assertManager(sc);
    await this.common.assertMembers(tenantId, [dto.memberId]);
    const open = await this.prisma.cellConsolidation.findFirst({
      where: { tenantId, memberId: dto.memberId, status: { notIn: [S.COMPLETED, S.INTERRUPTED] } },
      select: { id: true },
    });
    if (open) throw new BadRequestException('Esta pessoa já tem uma consolidação em andamento.');
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.cellConsolidation.create({
        data: {
          tenantId,
          memberId: dto.memberId,
          cellId: dto.cellId ?? null,
          decisionDate: toDay(dto.decisionDate ?? todayBr()),
          source: dto.source ?? 'Cadastro manual',
          createdById: user.userId,
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellConsolidation', entityId: r.id, action: 'CREATE', after: { memberId: dto.memberId, cellId: dto.cellId } },
        tx,
      );
      return r;
    });
    return this.detail(user, row.id);
  }

  async move(user: AuthUser, id: string, dto: MoveConsolidationDto) {
    const tenantId = user.tenantId;
    const cur = await this.rowOrThrow(user, id);
    const sc = await this.scope.of(user);
    const target = dto.status;
    const consolidator = dto.consolidatorMemberId !== undefined ? dto.consolidatorMemberId : cur.consolidatorMemberId;
    const supervisor = dto.supervisorMemberId !== undefined ? dto.supervisorMemberId : cur.supervisorMemberId;
    await this.common.assertMembers(tenantId, [consolidator, supervisor]);
    if ((target === S.ASSIGNED || target === S.FOLLOWING) && !consolidator) {
      throw new BadRequestException('Escolha o consolidador responsável.');
    }
    if (target === S.INTERRUPTED && !dto.reason) throw new BadRequestException('Informe o motivo de interromper o acompanhamento.');
    if ((cur.status === S.COMPLETED || cur.status === S.INTERRUPTED) && target !== cur.status) this.scope.assertManager(sc);
    const closing = target === S.COMPLETED || target === S.INTERRUPTED;
    const data: Prisma.CellConsolidationUncheckedUpdateInput = {
      status: target,
      consolidatorMemberId: consolidator,
      supervisorMemberId: supervisor,
      interruptedReason: target === S.INTERRUPTED ? (dto.reason ?? null) : null,
      finishedAt: closing ? new Date() : null,
    };
    if ((target === S.ASSIGNED || target === S.FOLLOWING) && !cur.assignedAt) data.assignedAt = new Date();
    if (target === S.DECISION || target === S.TRIAGE) data.assignedAt = null;
    await this.prisma.$transaction(async (tx) => {
      await tx.cellConsolidation.update({ where: { id }, data });
      await this.audit.record(
        {
          tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellConsolidation', entityId: id, action: 'UPDATE',
          before: { status: cur.status, consolidatorMemberId: cur.consolidatorMemberId },
          after: { status: target, consolidatorMemberId: consolidator },
        },
        tx,
      );
    });
    return this.detail(user, id);
  }

  async addNote(user: AuthUser, id: string, dto: ConsolidationNoteDto) {
    await this.rowOrThrow(user, id);
    await this.prisma.cellConsolidationNote.create({ data: { tenantId: user.tenantId, consolidationId: id, text: dto.text, createdById: user.userId } });
    return this.detail(user, id);
  }

  async remove(user: AuthUser, id: string) {
    await this.rowOrThrow(user, id);
    this.scope.assertManager(await this.scope.of(user));
    await this.prisma.$transaction(async (tx) => {
      await tx.cellConsolidation.delete({ where: { id } });
      await this.audit.record(
        { tenantId: user.tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellConsolidation', entityId: id, action: 'DELETE' },
        tx,
      );
    });
    return { ok: true };
  }
}
