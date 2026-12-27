import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type MemberChangeRequest, Prisma } from '@prisma/client';
import { maskCpfDigits } from '../../../common/mask-cpf';
import { pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { UpdateMemberDto } from '../dto/member.dto';
import { MembersService } from '../members.service';
import { type Actor, MODULE } from '../members.shared';
import { MembersTimelineService } from '../members-timeline.service';
import type { ChangeField, ListSiteRequestsQueryDto } from './site.dto';
import { fieldValue } from './site-profile.service';
import { lockMember } from './site-rules';

const FIELD_LABEL: Record<ChangeField, string> = {
  fullName: 'Nome', socialName: 'Nome social', email: 'E-mail', birthDate: 'Data de nascimento', cpf: 'CPF',
};

const decided = () => new ConflictException({ code: 'ALREADY_DECIDED', message: 'Este pedido já foi decidido.' });
/** O CPF não entra completo na auditoria, que mais gente lê. */
const forAudit = (field: ChangeField, value: string | null) => (field === 'cpf' && value ? maskCpfDigits(value) : value);

/** Leva o valor atual para fora da transação, que é desfeita quando a ficha mudou. */
class ValueChanged extends Error {
  constructor(readonly current: string | null) {
    super('VALUE_CHANGED');
  }
}

/** Fila da equipe: correções pedidas pela pessoa no site. */
@Injectable()
export class SiteChangeRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly members: MembersService,
    private readonly timeline: MembersTimelineService,
  ) {}

  async list(tenantId: string, q: ListSiteRequestsQueryDto) {
    const status = q.status ?? 'PENDING';
    const where: Prisma.MemberChangeRequestWhereInput = {
      tenantId, status, ...(q.q ? { member: { fullName: { contains: q.q, mode: 'insensitive' } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.memberChangeRequest.findMany({
        where, orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' }, ...pageArgs(q),
        include: { member: { select: { id: true, fullName: true, socialName: true, email: true, birthDate: true, cpf: true } } },
      }),
      this.prisma.memberChangeRequest.count({ where }),
    ]);
    return toPaged(
      rows.map((r) => ({
        id: r.id,
        status: r.status,
        field: r.field as ChangeField,
        fieldLabel: FIELD_LABEL[r.field as ChangeField] ?? r.field,
        member: { id: r.member.id, fullName: r.member.fullName },
        currentValue: r.status === 'PENDING' ? fieldValue(r.member, r.field as ChangeField) : null,
        requestedValue: r.requestedValue,
        message: r.message,
        createdAt: r.createdAt,
        decidedAt: r.decidedAt,
      })),
      total,
      q,
    );
  }

  /** Grava pelo mesmo caminho do painel; a troca de situação e a da ficha valem juntas ou não valem. */
  async approve(tenantId: string, actor: Actor, id: string) {
    const r = await this.find(tenantId, id);
    if (r.status !== 'PENDING') throw decided();
    const field = r.field as ChangeField;
    try {
      await this.members.updateCore(tenantId, actor, r.memberId, { [field]: r.requestedValue } as UpdateMemberDto, async (tx) => {
        await lockMember(tx, tenantId, r.memberId);
        const m = await tx.member.findFirst({ where: { id: r.memberId, tenantId } });
        if (!m) throw new NotFoundException('Pessoa não encontrada.');
        const current = fieldValue(m, field);
        const { count } = await tx.memberChangeRequest.updateMany({
          where: { id, tenantId, status: 'PENDING', requestedValue: r.requestedValue },
          data: { status: 'APPROVED', previousValue: null, requestedValue: null, decidedById: actor.id, decidedAt: new Date() },
        });
        if (!count) throw decided();
        if (current !== r.previousValue) throw new ValueChanged(current);
        if (field === 'cpf' && r.requestedValue) {
          const other = await tx.member.findFirst({ where: { tenantId, cpf: r.requestedValue, id: { not: m.id } }, select: { id: true } });
          if (other) {
            throw new ConflictException({
              code: 'CPF_IN_USE', message: 'Este CPF já está em outra ficha. Veja se é a mesma pessoa em Duplicados.',
            });
          }
        }
        await this.timeline.add(tx, tenantId, m.id, actor, {
          kind: 'SITE_CHANGE_APPROVED', title: `Correção pedida pelo site aprovada: ${FIELD_LABEL[field]}`,
        });
        await this.audit.record(
          {
            tenantId, actor, module: MODULE, entityType: 'Member', entityId: m.id, action: 'APPROVE',
            before: { [field]: forAudit(field, current) },
            after: { [field]: forAudit(field, r.requestedValue) },
            meta: { siteChangeRequestId: id },
          },
          tx,
        );
      });
    } catch (e) {
      if (!(e instanceof ValueChanged)) throw e;
      await this.prisma.memberChangeRequest.updateMany({ where: { id, tenantId, status: 'PENDING' }, data: { previousValue: e.current } });
      throw new ConflictException({
        code: 'VALUE_CHANGED', message: 'A ficha mudou depois do pedido. Confira o valor atual e tente de novo.',
      });
    }
    return { ok: true };
  }

  async reject(tenantId: string, actor: Actor, id: string, dto: { message: string }) {
    const r = await this.find(tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      // Mesma ordem da aprovação (ficha, depois pedido), para as duas não se travarem.
      await lockMember(tx, tenantId, r.memberId);
      const { count } = await tx.memberChangeRequest.updateMany({
        where: { id, tenantId, status: 'PENDING' },
        data: {
          status: 'REJECTED', message: dto.message, previousValue: null, requestedValue: null, decidedById: actor.id, decidedAt: new Date(),
        },
      });
      if (!count) throw decided();
      await this.timeline.add(tx, tenantId, r.memberId, actor, {
        kind: 'SITE_CHANGE_REJECTED',
        title: `Correção pedida pelo site recusada: ${FIELD_LABEL[r.field as ChangeField]}`,
        description: dto.message,
      });
      await this.audit.record(
        {
          tenantId, actor, module: MODULE, entityType: 'Member', entityId: r.memberId, action: 'UPDATE',
          meta: { siteChangeRequestId: id, rejected: true, field: r.field, message: dto.message },
        },
        tx,
      );
    });
    return { ok: true };
  }

  private async find(tenantId: string, id: string): Promise<MemberChangeRequest> {
    const r = await this.prisma.memberChangeRequest.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException('Pedido não encontrado.');
    return r;
  }
}
