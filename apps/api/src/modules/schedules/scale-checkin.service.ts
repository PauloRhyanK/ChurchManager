import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ScaleVolunteeringStatus } from '@prisma/client';
import { recordFaceUse } from '../members/face/members-face.record';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ScaleHistoryService } from './scale-history.service';
import { endOfLocalDay, localParts, memberDisplayName, notFound, startOfLocalDay } from './schedules.shared';

const S = ScaleVolunteeringStatus;

/** Check-in do dia: presença e saída marcadas à mão (ou pelo reconhecimento facial, ver `byMember`). */
@Injectable()
export class ScaleCheckinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly history: ScaleHistoryService,
    private readonly audit: AuditService,
  ) {}

  async events(tenantId: string, date?: string) {
    const day = date ?? localParts(new Date()).date;
    const events = await this.prisma.scaleEvent.findMany({
      where: { tenantId, startsAt: { gte: startOfLocalDay(day), lte: endOfLocalDay(day) }, volunteerings: { some: {} } },
      orderBy: { startsAt: 'asc' },
      include: { volunteerings: { select: { status: true } } },
    });
    return {
      date: day,
      items: events.map((e) => {
        const active = e.volunteerings.filter((v) => v.status !== S.DECLINED);
        return {
          id: e.id,
          name: e.name,
          time: localParts(e.startsAt).time,
          total: active.length,
          present: active.filter((v) => v.status === S.PRESENT).length,
          checkedOut: active.filter((v) => v.status === S.CHECKED_OUT).length,
        };
      }),
    };
  }

  async list(tenantId: string, eventId: string, ministryId?: string) {
    const event = await this.prisma.scaleEvent.findFirst({ where: { id: eventId, tenantId } });
    if (!event) notFound('Evento');
    const rows = await this.prisma.scaleVolunteering.findMany({
      where: { tenantId, eventId, status: { not: S.DECLINED }, ...(ministryId && { schedule: { ministryId } }) },
      include: { role: { select: { name: true } }, schedule: { select: { ministryId: true } } },
    });
    const [members, ministries] = await Promise.all([
      this.prisma.member.findMany({
        where: { tenantId, id: { in: [...new Set(rows.map((r) => r.memberId))] } },
        select: { id: true, fullName: true, socialName: true },
      }),
      this.prisma.ministry.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.schedule.ministryId))] } }, select: { id: true, name: true } }),
    ]);
    const names = new Map(members.map((m) => [m.id, memberDisplayName(m)]));
    const mName = new Map(ministries.map((m) => [m.id, m.name]));
    const p = localParts(event.startsAt);
    return {
      event: { id: event.id, name: event.name, date: p.date, time: p.time },
      items: rows
        .map((r) => ({
          id: r.id,
          memberId: r.memberId,
          name: names.get(r.memberId) ?? 'Pessoa',
          ministryName: mName.get(r.schedule.ministryId) ?? '',
          roleName: r.role.name,
          status: r.status,
          checkinAt: r.checkinAt,
          checkoutAt: r.checkoutAt,
        }))
        .sort((a, b) => a.ministryName.localeCompare(b.ministryName, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR')),
    };
  }

  private async act(tenantId: string, actorId: string, id: string, action: 'in' | 'out' | 'undo', where: Prisma.ScaleVolunteeringWhereInput, inTx?: (tx: Prisma.TransactionClient) => Promise<void>) {
    const v = await this.prisma.scaleVolunteering.findFirst({ where: { ...where, tenantId }, include: { role: { select: { name: true } } } });
    if (!v) notFound('Escala');
    if (v.status === S.DECLINED || v.status === S.NOT_NOTIFIED) throw new BadRequestException('Esta pessoa não está com escala ativa.');
    const now = new Date();
    let data: Prisma.ScaleVolunteeringUpdateInput;
    let text: string;
    if (action === 'in') {
      if (v.status === S.PRESENT) return { ok: true, status: v.status };
      data = { status: S.PRESENT, checkinAt: now, checkoutAt: null };
      text = 'chegou (presença marcada)';
    } else if (action === 'out') {
      if (v.status !== S.PRESENT) throw new BadRequestException('Marque a presença antes da saída.');
      data = { status: S.CHECKED_OUT, checkoutAt: now };
      text = 'saiu (saída marcada)';
    } else {
      if (v.status !== S.PRESENT && v.status !== S.CHECKED_OUT) throw new BadRequestException('Nada para desfazer.');
      data = { status: S.CONFIRMED, checkinAt: null, checkoutAt: null };
      text = 'teve a presença desfeita';
    }
    const m = await this.prisma.member.findFirst({ where: { id: v.memberId, tenantId }, select: { fullName: true, socialName: true } });
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleVolunteering.update({ where: { id: v.id }, data });
      await this.history.add(tenantId, v.eventId, { id: actorId }, 'CHECKIN', `${m ? memberDisplayName(m) : 'Pessoa'} ${text} (${v.role.name}).`, tx);
      await inTx?.(tx);
    });
    return { ok: true, status: (data.status as ScaleVolunteeringStatus) ?? v.status };
  }

  mark(tenantId: string, actorId: string, id: string, action: 'in' | 'out' | 'undo') {
    return this.act(tenantId, actorId, id, action, { id });
  }

  /**
   * Presença pelo reconhecimento facial: marca todas as funções da pessoa no evento.
   * Com `face` (rosto reconhecido de verdade), grava o uso (`FACE_MATCHED`) uma única vez, junto da
   * primeira marcação; repetir a leitura não marca nem registra de novo.
   */
  async byMember(tenantId: string, actorId: string, eventId: string, memberId: string, face?: { score: number; confirmed: boolean }) {
    const rows = await this.prisma.scaleVolunteering.findMany({
      where: { tenantId, eventId, memberId, status: { notIn: [S.DECLINED, S.NOT_NOTIFIED] } },
      select: { id: true, status: true, event: { select: { name: true } } },
    });
    if (!rows.length) throw new BadRequestException('Esta pessoa não está escalada neste evento.');
    const pending = rows.filter((r) => r.status !== S.PRESENT);
    for (const [i, r] of pending.entries()) {
      const record = face && i === 0
        ? (tx: Prisma.TransactionClient) =>
            recordFaceUse(tx, this.audit, {
              tenantId,
              memberId,
              actor: { id: actorId },
              context: 'SCHEDULE_CHECKIN',
              contextId: eventId,
              contextLabel: r.event.name,
              score: face.score,
              confirmed: face.confirmed,
            })
        : undefined;
      await this.act(tenantId, actorId, r.id, 'in', { id: r.id }, record);
    }
    return { ok: true, count: rows.length, alreadyPresent: pending.length === 0 };
  }
}
