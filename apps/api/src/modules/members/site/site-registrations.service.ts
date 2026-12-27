import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { formatDateOnly, formatTimeOnly } from '../../events/event-format.util';
import { type SiteIdentity, stateError } from './site-identity';
import { emailFilter, normalizeEmail, todaySaoPaulo } from './site-rules';

const EVENT = { select: { id: true, title: true, date: true, timeStart: true, location: true } };
type EventRow = { id: string; title: string; date: Date; timeStart: Date | null; location: string | null };

export type SiteRegistration = {
  id: string;
  kind: 'REGISTRATION' | 'TICKET';
  eventId: string;
  eventTitle: string;
  eventDate: string;
  eventTimeStart: string | null;
  eventLocation: string | null;
  participantName: string;
  status: 'CONFIRMED' | 'CANCELLED' | 'REFUNDED' | 'USED';
  ticketCode: string | null;
  checkedInAt: string | null;
};

const eventFields = (e: EventRow) => ({
  eventId: e.id,
  eventTitle: e.title,
  eventDate: formatDateOnly(e.date),
  eventTimeStart: formatTimeOnly(e.timeStart)?.slice(0, 5) ?? null,
  eventLocation: e.location,
});

/** Inscrições gratuitas e ingressos. Serve também a quem não tem ficha, desde que o e-mail esteja confirmado. */
@Injectable()
export class SiteRegistrationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(who: SiteIdentity, q: { period: 'upcoming' | 'past'; page: number; pageSize: number }) {
    if (who.state === 'EMAIL_NOT_VERIFIED') throw stateError(who.state);
    const tenantId = who.tenant.id;
    const memberId = who.state === 'READY' ? (who.member?.id ?? null) : null;
    const today = new Date(`${todaySaoPaulo()}T00:00:00.000Z`);
    const event = { date: q.period === 'past' ? { lt: today } : { gte: today } };
    const [regs, tickets] = await Promise.all([
      this.prisma.eventRegistration.findMany({
        where: { tenantId, event, OR: [{ email: emailFilter(who.email) }, ...(memberId ? [{ memberId }] : [])] },
        select: { id: true, name: true, email: true, memberId: true, checkedInAt: true, event: EVENT },
      }),
      memberId
        ? this.prisma.eventTicket.findMany({
            where: { tenantId, order: { event, payer: { memberId, tenantId } } },
            select: {
              id: true, holderName: true, status: true, checkedInAt: true, publicCode: true, order: { select: { event: EVENT } },
            },
          })
        : [],
    ]);
    const items: SiteRegistration[] = [
      ...regs
        // Segunda conferência, sem depender de como o banco compara o texto.
        .filter((r) => (memberId && r.memberId === memberId) || normalizeEmail(r.email) === who.email)
        .map((r) => ({
          id: r.id,
          kind: 'REGISTRATION' as const,
          ...eventFields(r.event),
          participantName: r.name,
          status: r.checkedInAt ? ('USED' as const) : ('CONFIRMED' as const),
          ticketCode: null,
          checkedInAt: r.checkedInAt?.toISOString() ?? null,
        })),
      ...tickets.map((t) => {
        const status = t.status === 'VALID' ? (t.checkedInAt ? ('USED' as const) : ('CONFIRMED' as const)) : t.status;
        return {
          id: t.id,
          kind: 'TICKET' as const,
          ...eventFields(t.order.event),
          participantName: t.holderName,
          status,
          ticketCode: status === 'CONFIRMED' ? t.publicCode : null,
          checkedInAt: t.checkedInAt?.toISOString() ?? null,
        };
      }),
    ];
    const key = (i: SiteRegistration) => `${i.eventDate} ${i.eventTimeStart ?? ''} ${i.id}`;
    const dir = q.period === 'past' ? -1 : 1;
    items.sort((a, b) => (key(a) < key(b) ? -dir : dir));
    const start = (q.page - 1) * q.pageSize;
    return { items: items.slice(start, start + q.pageSize), total: items.length, page: q.page, pageSize: q.pageSize };
  }
}
