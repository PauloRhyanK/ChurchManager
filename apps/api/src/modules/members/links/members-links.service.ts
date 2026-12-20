import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { maskCpfDigits } from '../../../common/mask-cpf';
import { pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { MembersService } from '../members.service';
import { MembersTimelineService } from '../members-timeline.service';
import { Actor, MODULE } from '../members.shared';
import { AcceptBatchDto, CreateFromPayersDto, ListLinksQueryDto } from './members-links.dto';

@Injectable()
export class MembersLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly members: MembersService,
    private readonly timeline: MembersTimelineService,
  ) {}

  /** Gera as sugestões novas. Quem já tem sugestão (aceita, recusada ou pendente) não repete. */
  async scan(tenantId: string, actor: Actor) {
    const t = tenantId;
    const payersCpf = await this.prisma.$executeRaw`
      INSERT INTO member_link_suggestions (id, tenant_id, member_id, source_type, source_id, match_by, status, created_at)
      SELECT gen_random_uuid(), p.tenant_id, m.id, 'PAYER_PROFILE', p.id, 'CPF', 'PENDING', now()
      FROM financial_payer_profiles p
      JOIN members m ON m.tenant_id = p.tenant_id AND m.cpf = p.cpf AND m.archived_at IS NULL
      WHERE p.tenant_id = ${t}::uuid AND p."memberId" IS NULL
      ON CONFLICT (member_id, source_type, source_id) DO NOTHING`;
    const regsLegacy = await this.prisma.$executeRaw`
      INSERT INTO member_link_suggestions (id, tenant_id, member_id, source_type, source_id, match_by, status, created_at)
      SELECT gen_random_uuid(), r.tenant_id, m.id, 'EVENT_REGISTRATION', r.id, 'LEGACY_USER', 'PENDING', now()
      FROM event_registrations r
      JOIN members m ON m.tenant_id = r.tenant_id AND m.legacy_user_id = r.user_id AND m.archived_at IS NULL
      WHERE r.tenant_id = ${t}::uuid AND r.member_id IS NULL AND r.user_id IS NOT NULL
      ON CONFLICT (member_id, source_type, source_id) DO NOTHING`;
    const payersEmail = await this.prisma.$executeRaw`
      INSERT INTO member_link_suggestions (id, tenant_id, member_id, source_type, source_id, match_by, status, created_at)
      SELECT gen_random_uuid(), p.tenant_id, m.id, 'PAYER_PROFILE', p.id, 'EMAIL_NAME', 'PENDING', now()
      FROM financial_payer_profiles p
      JOIN members m ON m.tenant_id = p.tenant_id AND m.archived_at IS NULL AND m.email IS NOT NULL
        AND lower(m.email) = lower(p.email)
        AND (lower(btrim(m.full_name)) = lower(btrim(p.name)) OR lower(btrim(coalesce(m.social_name, ''))) = lower(btrim(p.name)))
      WHERE p.tenant_id = ${t}::uuid AND p."memberId" IS NULL
        AND NOT EXISTS (SELECT 1 FROM member_link_suggestions s WHERE s.source_type = 'PAYER_PROFILE' AND s.source_id = p.id)
      ON CONFLICT (member_id, source_type, source_id) DO NOTHING`;
    const regsEmail = await this.prisma.$executeRaw`
      INSERT INTO member_link_suggestions (id, tenant_id, member_id, source_type, source_id, match_by, status, created_at)
      SELECT gen_random_uuid(), r.tenant_id, m.id, 'EVENT_REGISTRATION', r.id, 'EMAIL_NAME', 'PENDING', now()
      FROM event_registrations r
      JOIN members m ON m.tenant_id = r.tenant_id AND m.archived_at IS NULL AND m.email IS NOT NULL
        AND lower(m.email) = lower(r.email)
        AND (lower(btrim(m.full_name)) = lower(btrim(r.name)) OR lower(btrim(coalesce(m.social_name, ''))) = lower(btrim(r.name)))
      WHERE r.tenant_id = ${t}::uuid AND r.member_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM member_link_suggestions s WHERE s.source_type = 'EVENT_REGISTRATION' AND s.source_id = r.id)
      ON CONFLICT (member_id, source_type, source_id) DO NOTHING`;
    const found = payersCpf + regsLegacy + payersEmail + regsEmail;
    await this.audit.record({
      tenantId, actor, module: MODULE, entityType: 'MemberLinkSuggestion', entityId: tenantId, action: 'CREATE', meta: { scan: true, found },
    });
    return { found, ...(await this.summary(tenantId)) };
  }

  async summary(tenantId: string) {
    const [grouped, orphanPayers] = await Promise.all([
      this.prisma.memberLinkSuggestion.groupBy({
        by: ['matchBy'], where: { tenantId, status: 'PENDING' }, _count: { _all: true },
      }),
      this.prisma.financialPayerProfile.count({ where: { tenantId, memberId: null } }),
    ]);
    const pending: Record<string, number> = { CPF: 0, LEGACY_USER: 0, EMAIL_NAME: 0 };
    for (const g of grouped) pending[g.matchBy] = g._count._all;
    return { pending, orphanPayers };
  }

  async list(tenantId: string, q: ListLinksQueryDto) {
    const where: Prisma.MemberLinkSuggestionWhereInput = {
      tenantId,
      status: q.status ?? 'PENDING',
      ...(q.matchBy ? { matchBy: q.matchBy } : {}),
      ...(q.sourceType ? { sourceType: q.sourceType } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.memberLinkSuggestion.findMany({
        where, orderBy: { createdAt: 'desc' }, ...pageArgs(q),
        include: { member: { select: { id: true, fullName: true, cpf: true, email: true } } },
      }),
      this.prisma.memberLinkSuggestion.count({ where }),
    ]);
    const payerIds = rows.filter((r) => r.sourceType === 'PAYER_PROFILE').map((r) => r.sourceId);
    const regIds = rows.filter((r) => r.sourceType === 'EVENT_REGISTRATION').map((r) => r.sourceId);
    const [payers, regs] = await Promise.all([
      this.prisma.financialPayerProfile.findMany({ where: { id: { in: payerIds } }, select: { id: true, name: true, email: true, cpf: true } }),
      this.prisma.eventRegistration.findMany({
        where: { id: { in: regIds } }, select: { id: true, name: true, email: true, event: { select: { title: true } } },
      }),
    ]);
    const pm = new Map(payers.map((p) => [p.id, p]));
    const rm = new Map(regs.map((r) => [r.id, r]));
    const items = rows.map((r) => {
      const src =
        r.sourceType === 'PAYER_PROFILE'
          ? (() => { const p = pm.get(r.sourceId); return p ? { name: p.name, email: p.email, detail: `CPF ${maskCpfDigits(p.cpf)}` } : null; })()
          : (() => { const e = rm.get(r.sourceId); return e ? { name: e.name, email: e.email, detail: `Inscrição em ${e.event.title}` } : null; })();
      return {
        id: r.id, sourceType: r.sourceType, matchBy: r.matchBy, status: r.status, createdAt: r.createdAt,
        member: { id: r.member.id, fullName: r.member.fullName, email: r.member.email },
        source: src ?? { name: '(registro removido)', email: '', detail: '' },
      };
    });
    return toPaged(items, total, q);
  }

  /** Grava o `memberId` na origem. Devolve `false` se a origem já tem outra ficha ou sumiu. */
  private async apply(tx: Prisma.TransactionClient, tenantId: string, s: { sourceType: string; sourceId: string; memberId: string }) {
    const r =
      s.sourceType === 'PAYER_PROFILE'
        ? await tx.financialPayerProfile.updateMany({ where: { id: s.sourceId, tenantId, memberId: null }, data: { memberId: s.memberId } })
        : await tx.eventRegistration.updateMany({ where: { id: s.sourceId, tenantId, memberId: null }, data: { memberId: s.memberId } });
    return r.count > 0;
  }

  private async resolve(tx: Prisma.TransactionClient, tenantId: string, actor: Actor, id: string, accept: boolean) {
    const s = await tx.memberLinkSuggestion.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Sugestão não encontrada.');
    if (s.status !== 'PENDING') throw new ConflictException('Esta sugestão já foi resolvida.');
    let done = false;
    if (accept) {
      done = await this.apply(tx, tenantId, s);
      if (done) {
        await tx.memberLinkSuggestion.updateMany({
          where: { tenantId, sourceType: s.sourceType, sourceId: s.sourceId, status: 'PENDING', id: { not: s.id } },
          data: { status: 'REJECTED', resolvedById: actor.id, resolvedAt: new Date() },
        });
      }
    }
    await tx.memberLinkSuggestion.update({
      where: { id },
      data: { status: accept && done ? 'ACCEPTED' : 'REJECTED', resolvedById: actor.id, resolvedAt: new Date() },
    });
    await this.audit.record(
      { tenantId, actor, module: MODULE, entityType: 'MemberLinkSuggestion', entityId: id, action: 'UPDATE', meta: { accepted: accept && done, sourceType: s.sourceType, sourceId: s.sourceId, memberId: s.memberId } },
      tx,
    );
    return accept && done;
  }

  async accept(tenantId: string, actor: Actor, id: string) {
    const ok = await this.prisma.$transaction((tx) => this.resolve(tx, tenantId, actor, id, true));
    if (!ok) throw new ConflictException('O registro já está ligado a outra pessoa.');
    return { ok: true };
  }

  async reject(tenantId: string, actor: Actor, id: string) {
    await this.prisma.$transaction((tx) => this.resolve(tx, tenantId, actor, id, false));
    return { ok: true };
  }

  /** Aceita em lote só CPF e usuário legado. */
  async acceptBatch(tenantId: string, actor: Actor, dto: AcceptBatchDto) {
    if ((dto.matchBy as string) === 'EMAIL_NAME') throw new BadRequestException('E-mail e nome exigem aceite um a um.');
    const ids = await this.prisma.memberLinkSuggestion.findMany({
      where: { tenantId, status: 'PENDING', matchBy: dto.matchBy, ...(dto.sourceType ? { sourceType: dto.sourceType } : {}) },
      select: { id: true }, take: 2000,
    });
    let accepted = 0;
    let skipped = 0;
    for (const { id } of ids) {
      try {
        (await this.prisma.$transaction((tx) => this.resolve(tx, tenantId, actor, id, true))) ? accepted++ : skipped++;
      } catch {
        skipped++;
      }
    }
    return { accepted, skipped };
  }

  /** Cria ficha (visitante) para pagadores que não têm pessoa ligada. */
  async createFromPayers(tenantId: string, actor: Actor, dto: CreateFromPayersDto) {
    const payers = await this.prisma.financialPayerProfile.findMany({
      where: { tenantId, memberId: null, ...(dto.payerIds?.length ? { id: { in: dto.payerIds } } : {}) },
      take: 2000,
    });
    let created = 0;
    let linked = 0;
    const errors: { name: string; message: string }[] = [];
    for (const p of payers) {
      try {
        const same = await this.prisma.member.findFirst({ where: { tenantId, cpf: p.cpf }, select: { id: true } });
        let memberId = same?.id;
        if (!memberId) {
          memberId = await this.members.createCore(tenantId, actor, {
            fullName: p.name.trim().length >= 2 ? p.name.trim() : `Pagador ${p.cpf.slice(0, 3)}`,
            cpf: p.cpf,
            email: p.email,
            phone: p.phone?.replace(/\D/g, '') || undefined,
            status: 'VISITOR',
          } as never);
          created++;
        } else linked++;
        await this.prisma.$transaction(async (tx) => {
          await tx.financialPayerProfile.update({ where: { id: p.id }, data: { memberId } });
          await this.timeline.add(tx, tenantId, memberId!, actor, {
            kind: 'NOTE', title: 'Ficha ligada a um pagador existente', description: `Pagador: ${p.name}`,
          });
          await this.audit.record(
            { tenantId, actor, module: MODULE, entityType: 'FinancialPayerProfile', entityId: p.id, action: 'UPDATE', meta: { memberId, createdFromPayer: !same } },
            tx,
          );
        });
      } catch (e) {
        errors.push({ name: p.name, message: e instanceof Error ? e.message : 'Erro ao criar a ficha.' });
      }
    }
    return { created, linked, errors };
  }

  /** Inscrições e ingressos ligados à pessoa. */
  async memberEvents(tenantId: string, memberId: string) {
    const m = await this.prisma.member.findFirst({ where: { id: memberId, tenantId }, select: { id: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    const [regs, tickets] = await Promise.all([
      this.prisma.eventRegistration.findMany({
        where: { tenantId, memberId }, orderBy: { createdAt: 'desc' }, take: 200,
        select: { id: true, name: true, createdAt: true, event: { select: { id: true, title: true, date: true } } },
      }),
      this.prisma.eventTicket.findMany({
        where: { tenantId, order: { payer: { memberId } } }, orderBy: { createdAt: 'desc' }, take: 200,
        select: {
          id: true, holderName: true, status: true, checkedInAt: true, publicCode: true, createdAt: true,
          ticketType: { select: { name: true } },
          order: { select: { id: true, status: true, totalCents: true, event: { select: { id: true, title: true, date: true } } } },
        },
      }),
    ]);
    return {
      registrations: regs.map((r) => ({
        id: r.id, name: r.name, createdAt: r.createdAt, eventId: r.event.id, eventTitle: r.event.title, eventDate: r.event.date.toISOString().slice(0, 10),
      })),
      tickets: tickets.map((t) => ({
        id: t.id, holderName: t.holderName, status: t.status, checkedInAt: t.checkedInAt, publicCode: t.publicCode,
        ticketType: t.ticketType.name, orderStatus: t.order.status, totalCents: t.order.totalCents,
        eventId: t.order.event.id, eventTitle: t.order.event.title, eventDate: t.order.event.date.toISOString().slice(0, 10),
      })),
    };
  }
}
