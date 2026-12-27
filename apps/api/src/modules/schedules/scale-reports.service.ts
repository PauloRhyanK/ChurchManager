import { Injectable } from '@nestjs/common';
import { ScaleVolunteeringStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReportQueryDto } from './dto/schedules-ops.dto';
import { endOfLocalDay, memberDisplayName, notFound, startOfLocalDay } from './schedules.shared';

const S = ScaleVolunteeringStatus;

/** Relatórios de participação (por voluntário e por ministério) e histórico do evento. */
@Injectable()
export class ScaleReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async rows(tenantId: string, q: ReportQueryDto) {
    return this.prisma.scaleVolunteering.findMany({
      where: {
        tenantId,
        event: { startsAt: { gte: startOfLocalDay(q.from), lte: endOfLocalDay(q.to) } },
        ...(q.ministryId && { schedule: { ministryId: q.ministryId } }),
      },
      select: { memberId: true, status: true, schedule: { select: { ministryId: true } }, event: { select: { startsAt: true } } },
    });
  }

  private count(rows: { status: ScaleVolunteeringStatus; event: { startsAt: Date } }[]) {
    const now = new Date();
    const notified = rows.filter((r) => r.status !== S.NOT_NOTIFIED);
    const present = rows.filter((r) => r.status === S.PRESENT || r.status === S.CHECKED_OUT).length;
    return {
      scheduled: rows.length,
      confirmed: rows.filter((r) => r.status === S.CONFIRMED || r.status === S.PRESENT || r.status === S.CHECKED_OUT).length,
      pending: rows.filter((r) => r.status === S.PENDING).length,
      declined: rows.filter((r) => r.status === S.DECLINED).length,
      swaps: rows.filter((r) => r.status === S.SWAP_REQUESTED).length,
      present,
      // Falta: evento já passou, a pessoa estava escalada de verdade e não há presença marcada.
      absent: notified.filter((r) => r.event.startsAt < now && (r.status === S.CONFIRMED || r.status === S.PENDING)).length,
    };
  }

  async volunteers(tenantId: string, q: ReportQueryDto) {
    const rows = await this.rows(tenantId, q);
    const byMember = new Map<string, typeof rows>();
    for (const r of rows) byMember.set(r.memberId, [...(byMember.get(r.memberId) ?? []), r]);
    const members = byMember.size
      ? await this.prisma.member.findMany({ where: { tenantId, id: { in: [...byMember.keys()] } }, select: { id: true, fullName: true, socialName: true } })
      : [];
    const names = new Map(members.map((m) => [m.id, memberDisplayName(m)]));
    return {
      items: [...byMember.entries()]
        .map(([memberId, list]) => ({ memberId, name: names.get(memberId) ?? 'Pessoa', ...this.count(list) }))
        .sort((a, b) => b.scheduled - a.scheduled || a.name.localeCompare(b.name, 'pt-BR')),
    };
  }

  async ministries(tenantId: string, q: ReportQueryDto) {
    const rows = await this.rows(tenantId, q);
    const ministries = await this.prisma.ministry.findMany({ where: { tenantId, active: true }, select: { id: true, name: true } });
    const items = ministries
      .map((m) => {
        const list = rows.filter((r) => r.schedule.ministryId === m.id);
        return { ministryId: m.id, name: m.name, volunteers: new Set(list.map((r) => r.memberId)).size, ...this.count(list) };
      })
      .filter((m) => m.scheduled > 0)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return { items };
  }

  async eventHistory(tenantId: string, eventId: string) {
    const event = await this.prisma.scaleEvent.findFirst({ where: { id: eventId, tenantId }, select: { id: true } });
    if (!event) notFound('Evento');
    const rows = await this.prisma.scaleEventHistory.findMany({
      where: { tenantId, eventId },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return {
      items: rows.map((r) => ({ id: r.id, kind: r.kind, description: r.description, actorName: r.actorName, createdAt: r.createdAt })),
    };
  }
}
