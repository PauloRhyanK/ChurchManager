import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CellStatus, MemberStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth-user';
import { MembersService } from '../members/members.service';
import { PRIVATE_IMAGE_TYPES, PrivateStorageService } from '../storage/private-storage.service';
import { CellsCommonService } from './cells-common.service';
import { CellsConsolidationService } from './cells-consolidation.service';
import { CellsOfferingService } from './cells-offering.service';
import { CellsPlanningService } from './cells-planning.service';
import { CellsScopeService } from './cells-scope.service';
import { CellsService } from './cells.service';
import { MEETING_PHOTO_FOLDER, MODULE, addDays, dayStr, todayBr, toDay } from './cells.shared';
import { RangeQueryDto, SaveMeetingDto } from './dto/cells.dto';

@Injectable()
export class CellsMeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scope: CellsScopeService,
    private readonly common: CellsCommonService,
    private readonly cells: CellsService,
    private readonly members: MembersService,
    private readonly storage: PrivateStorageService,
    private readonly consolidation: CellsConsolidationService,
    private readonly offering: CellsOfferingService,
    private readonly planning: CellsPlanningService,
  ) {}

  private range(q: RangeQueryDto, defaultDays: number) {
    const to = q.to ?? todayBr();
    const from = q.from ?? addDays(to, -defaultDays);
    if (from > to) throw new BadRequestException('A data inicial não pode ser maior que a final.');
    if (new Date(to).getTime() - new Date(from).getTime() > 400 * 86_400_000) {
      throw new BadRequestException('Escolha um período de até 400 dias.');
    }
    return { from, to };
  }

  // ----- lista -----

  async list(user: AuthUser, cellId: string, q: RangeQueryDto) {
    await this.scope.assertCell(user, cellId);
    const { from, to } = this.range(q, 90);
    const rows = await this.prisma.cellMeeting.findMany({
      where: { tenantId: user.tenantId, cellId, date: { gte: toDay(from), lte: toDay(to) } },
      include: { attendances: true, lesson: { select: { title: true } } },
      orderBy: { date: 'desc' },
      take: 400,
    });
    const people = await this.common.memberMap(user.tenantId, rows.map((r) => r.speakerMemberId));
    return {
      from,
      to,
      items: rows.map((m) => ({
        id: m.id,
        date: dayStr(m.date),
        canceled: m.canceled,
        cancelReason: m.cancelReason,
        speaker: m.speakerMemberId ? (people.get(m.speakerMemberId)?.name ?? null) : null,
        topic: m.lesson?.title ?? m.otherTopic,
        presentCount: m.attendances.filter((a) => a.present && !a.isVisitor).length,
        visitorsCount: m.attendances.filter((a) => a.isVisitor).length,
        godPresence: m.godPresence,
        decisionsCount: m.decisionsCount,
        offeringCents: m.offeringCents,
        supervisorVisit: m.supervisorVisit,
      })),
    };
  }

  // ----- detalhe -----

  async detail(user: AuthUser, cellId: string, meetingId: string) {
    await this.scope.assertCell(user, cellId);
    const tenantId = user.tenantId;
    const m = await this.prisma.cellMeeting.findFirst({
      where: { id: meetingId, cellId, tenantId },
      include: { attendances: true },
    });
    if (!m) throw new NotFoundException('Reunião não encontrada.');
    const people = await this.common.memberMap(tenantId, [m.speakerMemberId, ...m.attendances.map((a) => a.memberId)]);
    const nameOf = (id: string) => people.get(id)?.name ?? 'Pessoa removida';
    return {
      id: m.id,
      cellId,
      date: dayStr(m.date),
      canceled: m.canceled,
      cancelReason: m.cancelReason,
      speaker: m.speakerMemberId ? { memberId: m.speakerMemberId, name: nameOf(m.speakerMemberId) } : null,
      lessonId: m.lessonId,
      otherTopic: m.otherTopic,
      godPresence: m.godPresence,
      happenings: m.happenings,
      supervisorVisit: m.supervisorVisit,
      decisionsCount: m.decisionsCount,
      offeringCents: m.offeringCents,
      ledgerEntryId: m.ledgerEntryId,
      photoUrl: await this.common.signedUrl(m.photoKey),
      present: m.attendances.filter((a) => a.present && !a.isVisitor).map((a) => ({ memberId: a.memberId, name: nameOf(a.memberId) })),
      visitors: m.attendances.filter((a) => a.isVisitor).map((a) => ({ memberId: a.memberId, name: nameOf(a.memberId) })),
    };
  }

  /** Dados para abrir o formulário "Lançar frequência". */
  async form(user: AuthUser, cellId: string) {
    const { cell } = await this.scope.assertCell(user, cellId);
    const tenantId = user.tenantId;
    const detail = await this.cells.detail(user, cellId);
    const ids = await this.cells.rosterIds(tenantId, cellId);
    const map = await this.common.memberMap(tenantId, ids);
    const leaders = new Map(detail.leaders.map((l) => [l.memberId, l.role]));
    const roster = ids
      .map((id) => map.get(id))
      .filter((m): m is NonNullable<typeof m> => !!m)
      .map((m) => ({ memberId: m.id, name: m.name, leaderRole: leaders.get(m.id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return {
      cellId,
      cellName: cell.name,
      suggestedDate: detail.expectedDate ?? todayBr(),
      defaultSpeakerId: detail.leaders.find((l) => l.role === 'LEADER')?.memberId ?? null,
      roster,
    };
  }

  // ----- salvar -----

  private async prepare(user: AuthUser, cellId: string, dto: SaveMeetingDto, meetingId?: string) {
    const tenantId = user.tenantId;
    const { cell } = await this.scope.assertCell(user, cellId);
    if (cell.status !== CellStatus.ACTIVE) throw new ConflictException('A célula está encerrada.');
    toDay(dto.date);
    if (dto.date > todayBr()) throw new BadRequestException('Não é possível lançar uma reunião com data futura.');
    const dup = await this.prisma.cellMeeting.findFirst({
      where: { tenantId, cellId, date: toDay(dto.date), ...(meetingId ? { id: { not: meetingId } } : {}) },
      select: { id: true },
    });
    if (dup) throw new ConflictException('Já existe um lançamento para esta data.');
    const canceled = !!dto.canceled;
    if (canceled) return { canceled, present: [] as string[], visitors: [] as string[], newVisitors: [], decided: [] as string[] };
    if (!dto.speakerMemberId) throw new BadRequestException('Informe quem ministrou a reunião.');
    if (!dto.lessonId && !dto.otherTopic) throw new BadRequestException('Escolha a lição da igreja ou informe o tema.');
    if (dto.lessonId) {
      const l = await this.prisma.cellLesson.findFirst({ where: { id: dto.lessonId, tenantId }, select: { id: true } });
      if (!l) throw new BadRequestException('Lição não encontrada.');
    }
    // Quem participa hoje ou participava na data da reunião.
    const roster = new Set([...(await this.cells.rosterIds(tenantId, cellId)), ...(await this.cells.rosterIds(tenantId, cellId, dto.date))]);
    const present = [...new Set(dto.presentMemberIds ?? [])];
    // Quem aparece como presente precisa estar na célula (participante atual ou líder), ou volta como visitante.
    const outsiders = present.filter((id) => !roster.has(id));
    if (meetingId) {
      // Ao editar, quem já tinha presença (ex-participante) continua válido.
      const prev = await this.prisma.cellAttendance.findMany({ where: { meetingId, isVisitor: false }, select: { memberId: true } });
      const prevIds = new Set(prev.map((p) => p.memberId));
      const bad = outsiders.filter((id) => !prevIds.has(id));
      if (bad.length) throw new BadRequestException('Há pessoas marcadas que não fazem parte da célula.');
    } else if (outsiders.length) {
      throw new BadRequestException('Há pessoas marcadas que não fazem parte da célula.');
    }
    const visitors = [...new Set(dto.visitorMemberIds ?? [])].filter((id) => !present.includes(id));
    await this.common.assertMembers(tenantId, [dto.speakerMemberId, ...visitors]);
    const decided = [...new Set(dto.decisionMemberIds ?? [])];
    if (decided.some((id) => !present.includes(id) && !visitors.includes(id))) {
      throw new BadRequestException('Quem fez a decisão por Cristo precisa estar entre os presentes ou visitantes.');
    }
    return { canceled, present, visitors, newVisitors: dto.newVisitors ?? [], decided };
  }

  private async createVisitors(user: AuthUser, list: Array<{ fullName: string; phone?: string | null }>) {
    const ids: string[] = [];
    for (const v of list) {
      const id = await this.members.createCore(
        user.tenantId,
        { id: user.userId },
        {
          fullName: v.fullName,
          phone: v.phone ?? undefined,
          status: MemberStatus.VISITOR,
        } as never,
      );
      ids.push(id);
    }
    return ids;
  }

  /** Quem decidiu: os marcados + os visitantes novos marcados. O total da reunião nunca fica abaixo disso. */
  private decisions(dto: SaveMeetingDto, prep: { decided: string[]; newVisitors: Array<{ decided?: boolean }> }, newIds: string[]) {
    const ids = [...new Set([...prep.decided, ...newIds.filter((_, i) => prep.newVisitors[i]?.decided)])];
    return { ids, count: Math.max(dto.decisionsCount ?? 0, ids.length) };
  }

  private async afterSave(user: AuthUser, cellId: string, meetingId: string, creating: boolean) {
    const { cell } = await this.scope.assertCell(user, cellId);
    const m = await this.prisma.cellMeeting.findFirstOrThrow({ where: { id: meetingId, tenantId: user.tenantId } });
    if (creating && cell.rolesRotate && !m.canceled) await this.planning.rotateRoles(user.tenantId, cellId, user.userId);
    const ledger = await this.offering.sync(user, cell, m);
    return ledger;
  }

  async create(user: AuthUser, cellId: string, dto: SaveMeetingDto) {
    const tenantId = user.tenantId;
    const prep = await this.prepare(user, cellId, dto);
    const newIds = await this.createVisitors(user, prep.newVisitors);
    const visitorIds = [...prep.visitors, ...newIds];
    const dec = this.decisions(dto, prep, newIds);
    const id = await this.prisma.$transaction(async (tx) => {
      const m = await tx.cellMeeting.create({
        data: { ...this.fields({ ...dto, decisionsCount: dec.count }, prep.canceled), tenantId, cellId, date: toDay(dto.date), createdById: user.userId },
      });
      await this.writeAttendance(tx, tenantId, cellId, m.id, dto.date, prep.present, visitorIds, prep.canceled);
      if (!prep.canceled) await this.consolidation.fromMeeting(tx, tenantId, { id: m.id, cellId, date: dto.date }, dec.ids, user.userId);
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: 'CellMeeting',
          entityId: m.id,
          action: 'CREATE',
          after: { cellId, date: dto.date, canceled: prep.canceled },
        },
        tx,
      );
      return m.id;
    });
    const ledger = await this.afterSave(user, cellId, id, true);
    return { ...(await this.detail(user, cellId, id)), ledger };
  }

  async update(user: AuthUser, cellId: string, meetingId: string, dto: SaveMeetingDto) {
    const tenantId = user.tenantId;
    const cur = await this.prisma.cellMeeting.findFirst({ where: { id: meetingId, cellId, tenantId } });
    if (!cur) throw new NotFoundException('Reunião não encontrada.');
    const prep = await this.prepare(user, cellId, dto, meetingId);
    const newIds = await this.createVisitors(user, prep.newVisitors);
    const visitorIds = [...prep.visitors, ...newIds];
    const dec = this.decisions(dto, prep, newIds);
    await this.prisma.$transaction(async (tx) => {
      await tx.cellMeeting.update({
        where: { id: meetingId },
        data: { ...this.fields({ ...dto, decisionsCount: dec.count }, prep.canceled), date: toDay(dto.date) },
      });
      await tx.cellAttendance.deleteMany({ where: { meetingId } });
      await this.writeAttendance(tx, tenantId, cellId, meetingId, dto.date, prep.present, visitorIds, prep.canceled);
      if (prep.canceled) await this.consolidation.dropFromMeeting(tx, tenantId, meetingId);
      else await this.consolidation.fromMeeting(tx, tenantId, { id: meetingId, cellId, date: dto.date }, dec.ids, user.userId);
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: 'CellMeeting',
          entityId: meetingId,
          action: 'UPDATE',
          before: { date: dayStr(cur.date), canceled: cur.canceled, offeringCents: cur.offeringCents },
          after: { date: dto.date, canceled: prep.canceled, offeringCents: dto.offeringCents ?? 0 },
        },
        tx,
      );
    });
    const ledger = await this.afterSave(user, cellId, meetingId, false);
    return { ...(await this.detail(user, cellId, meetingId)), ledger };
  }

  private fields(dto: SaveMeetingDto, canceled: boolean) {
    if (canceled) {
      return {
        canceled: true,
        cancelReason: dto.cancelReason ?? null,
        speakerMemberId: null,
        lessonId: null,
        otherTopic: null,
        godPresence: null,
        happenings: null,
        supervisorVisit: false,
        decisionsCount: 0,
        offeringCents: 0,
      };
    }
    return {
      canceled: false,
      cancelReason: null,
      speakerMemberId: dto.speakerMemberId ?? null,
      lessonId: dto.lessonId ?? null,
      otherTopic: dto.lessonId ? null : (dto.otherTopic ?? null),
      godPresence: dto.godPresence ?? null,
      happenings: dto.happenings ?? null,
      supervisorVisit: !!dto.supervisorVisit,
      decisionsCount: dto.decisionsCount ?? 0,
      offeringCents: dto.offeringCents ?? 0,
    };
  }

  /** Grava uma linha por pessoa que estava na célula naquele dia (presente ou ausente) e uma por visitante. */
  private async writeAttendance(
    tx: Prisma.TransactionClient,
    tenantId: string,
    cellId: string,
    meetingId: string,
    date: string,
    present: string[],
    visitors: string[],
    canceled: boolean,
  ) {
    if (canceled) return;
    const roster = await this.cells.rosterIds(tenantId, cellId, date);
    const everyone = [...new Set([...roster, ...present])];
    const rows = [
      ...everyone.map((memberId) => ({ tenantId, meetingId, memberId, present: present.includes(memberId), isVisitor: false })),
      ...visitors.filter((v) => !everyone.includes(v)).map((memberId) => ({ tenantId, meetingId, memberId, present: true, isVisitor: true })),
    ];
    if (rows.length) await tx.cellAttendance.createMany({ data: rows });
  }

  async remove(user: AuthUser, cellId: string, meetingId: string) {
    const tenantId = user.tenantId;
    await this.scope.assertCell(user, cellId);
    const cur = await this.prisma.cellMeeting.findFirst({ where: { id: meetingId, cellId, tenantId } });
    if (!cur) throw new NotFoundException('Reunião não encontrada.');
    // Período fechado no Financeiro: o 409 sobe e a reunião continua como está.
    await this.offering.cancelForMeeting(user, cur);
    await this.prisma.$transaction(async (tx) => {
      await this.consolidation.dropFromMeeting(tx, tenantId, meetingId);
      await tx.cellMeeting.delete({ where: { id: meetingId } });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: 'CellMeeting',
          entityId: meetingId,
          action: 'DELETE',
          before: { cellId, date: dayStr(cur.date), offeringCents: cur.offeringCents },
        },
        tx,
      );
    });
    if (cur.photoKey) await this.storage.deletePrivateObject(cur.photoKey).catch(() => undefined);
    return { ok: true };
  }

  async setPhoto(user: AuthUser, cellId: string, meetingId: string, body: Buffer | undefined) {
    const tenantId = user.tenantId;
    await this.scope.assertCell(user, cellId);
    const cur = await this.prisma.cellMeeting.findFirst({ where: { id: meetingId, cellId, tenantId } });
    if (!cur) throw new NotFoundException('Reunião não encontrada.');
    const { key } = await this.storage.uploadPrivateFile({
      tenantId,
      folder: MEETING_PHOTO_FOLDER,
      body: body as Buffer,
      accept: PRIVATE_IMAGE_TYPES,
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.cellMeeting.update({ where: { id: meetingId }, data: { photoKey: key } });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellMeeting', entityId: meetingId, action: 'UPDATE', meta: { fields: ['photo'] } },
        tx,
      );
    });
    if (cur.photoKey) await this.storage.deletePrivateObject(cur.photoKey).catch(() => undefined);
    return { photoUrl: await this.common.signedUrl(key) };
  }

  async removePhoto(user: AuthUser, cellId: string, meetingId: string) {
    const tenantId = user.tenantId;
    await this.scope.assertCell(user, cellId);
    const cur = await this.prisma.cellMeeting.findFirst({ where: { id: meetingId, cellId, tenantId } });
    if (!cur) throw new NotFoundException('Reunião não encontrada.');
    if (cur.photoKey) await this.storage.deletePrivateObject(cur.photoKey);
    await this.prisma.cellMeeting.update({ where: { id: meetingId }, data: { photoKey: null } });
    return { photoUrl: null };
  }

  // ----- grade de frequência -----

  async grid(user: AuthUser, cellId: string, q: RangeQueryDto) {
    const tenantId = user.tenantId;
    await this.scope.assertCell(user, cellId);
    const { from, to } = this.range(q, 84);
    const meetings = await this.prisma.cellMeeting.findMany({
      where: { tenantId, cellId, date: { gte: toDay(from), lte: toDay(to) } },
      include: { attendances: true },
      orderBy: { date: 'asc' },
    });
    const [parts, leaders] = await Promise.all([
      this.prisma.cellParticipant.findMany({ where: { tenantId, cellId } }),
      this.prisma.cellLeader.findMany({ where: { tenantId, cellId } }),
    ]);
    const roleOf = new Map(leaders.map((l) => [l.memberId, l.role as string]));
    const attended = new Set(meetings.flatMap((m) => m.attendances.filter((a) => !a.isVisitor && a.present).map((a) => a.memberId)));
    // Quem entra na grade: líderes, participantes que estavam na célula no período e ex-participantes que compareceram.
    const rows = new Map<string, { joined: string; left: string | null; former: boolean }>();
    for (const p of parts) {
      const joined = dayStr(p.joinedAt) as string;
      const left = dayStr(p.leftAt);
      const overlaps = joined <= to && (!left || left >= from);
      if (!overlaps && !attended.has(p.memberId)) continue;
      const prev = rows.get(p.memberId);
      rows.set(p.memberId, {
        joined: prev ? (prev.joined < joined ? prev.joined : joined) : joined,
        left: prev && (!prev.left || !left) ? null : left,
        former: !!left && !parts.some((x) => x.memberId === p.memberId && !x.leftAt),
      });
    }
    for (const l of leaders) if (!rows.has(l.memberId)) rows.set(l.memberId, { joined: '0000-01-01', left: null, former: false });
    for (const id of attended) if (!rows.has(id)) rows.set(id, { joined: '0000-01-01', left: null, former: true });
    const visitorIds = meetings.flatMap((m) => m.attendances.filter((a) => a.isVisitor).map((a) => a.memberId));
    const map = await this.common.memberMap(tenantId, [...rows.keys(), ...visitorIds]);
    const held = meetings.filter((m) => !m.canceled);
    const people = [...rows.entries()].map(([memberId, r]) => {
      const marks: Record<string, boolean | null> = {};
      let eligible = 0;
      let present = 0;
      for (const m of meetings) {
        const d = dayStr(m.date) as string;
        const inside = d >= r.joined && (!r.left || d <= r.left);
        const att = m.attendances.find((a) => a.memberId === memberId && !a.isVisitor);
        if (m.canceled) {
          marks[m.id] = null;
          continue;
        }
        if (att) marks[m.id] = att.present;
        else marks[m.id] = inside ? false : null;
        if (marks[m.id] !== null) {
          eligible += 1;
          if (marks[m.id]) present += 1;
        }
      }
      const info = map.get(memberId);
      return {
        memberId,
        name: info?.name ?? 'Pessoa removida',
        phone: info?.phone ?? null,
        role: roleOf.get(memberId) ?? (r.former ? 'FORMER' : 'PARTICIPANT'),
        marks,
        presentCount: present,
        eligibleCount: eligible,
        percent: eligible ? Math.round((present / eligible) * 100) : null,
      };
    });
    const order: Record<string, number> = { LEADER: 0, ASSISTANT: 1, PARTICIPANT: 2, FORMER: 3 };
    people.sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name, 'pt-BR'));
    const totalVisitors = held.reduce((n, m) => n + m.attendances.filter((a) => a.isVisitor).length, 0);
    const totalPresent = held.reduce((n, m) => n + m.attendances.filter((a) => a.present && !a.isVisitor).length, 0);
    return {
      from,
      to,
      meetings: meetings.map((m) => ({
        id: m.id,
        date: dayStr(m.date),
        canceled: m.canceled,
        cancelReason: m.cancelReason,
        presentCount: m.attendances.filter((a) => a.present && !a.isVisitor).length,
        visitorsCount: m.attendances.filter((a) => a.isVisitor).length,
        visitors: m.attendances.filter((a) => a.isVisitor).map((a) => map.get(a.memberId)?.name ?? 'Visitante'),
      })),
      people,
      totals: {
        meetingsHeld: held.length,
        meetingsCanceled: meetings.length - held.length,
        averagePresent: held.length ? Math.round((totalPresent / held.length) * 10) / 10 : 0,
        averageVisitors: held.length ? Math.round((totalVisitors / held.length) * 10) / 10 : 0,
        totalVisitors,
      },
    };
  }
}
