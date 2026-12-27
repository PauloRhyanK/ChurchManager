import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type Member, Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { normalizeCpf } from '../../../common/cpf';
import { maskCpfDigits } from '../../../common/mask-cpf';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { UpdateMemberDto } from '../dto/member.dto';
import { dateOnlyToString, MODULE, SITE_ACTOR, STATUS_LABEL } from '../members.shared';
import { MembersTimelineService } from '../members-timeline.service';
import type { ChangeField, CreateChangeRequestDto, SiteAddressDto, UpdateContactDto } from './site.dto';
import { type ReadySiteIdentity, stateError } from './site-identity';
import { assertSelfService, cancelPendingChanges, DAY_MS, isAdult, lockMember, minorError, normalizeEmail, parseBirthDate } from './site-rules';

const ADDRESS_KEYS = ['zipCode', 'street', 'streetNumber', 'complement', 'district', 'city', 'state'] as const;
const DECIDED_VISIBLE_DAYS = 30;

/** Valor do campo na ficha, no formato em que o pedido de correção o guarda. */
export function fieldValue(m: Pick<Member, ChangeField>, field: ChangeField): string | null {
  return field === 'birthDate' ? dateOnlyToString(m.birthDate) : m[field];
}

/** Os próprios dados: ver, mudar contato na hora e pedir correção do resto. */
@Injectable()
export class SiteProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly timeline: MembersTimelineService,
  ) {}

  async profile(who: ReadySiteIdentity) {
    assertSelfService(who.member);
    const m = await this.prisma.member.findFirst({
      where: this.own(who),
      include: { title: { select: { name: true } }, branch: { select: { name: true } } },
    });
    if (!m) throw stateError('NO_PROFILE');
    const changes = await this.prisma.memberChangeRequest.findMany({
      where: {
        tenantId: who.tenant.id,
        memberId: m.id,
        // Pedido feito por uma conta ligada antes desta não é desta pessoa.
        ...(m.siteLinkedAt ? { createdAt: { gte: m.siteLinkedAt } } : {}),
        OR: [
          { status: 'PENDING' },
          { status: { in: ['APPROVED', 'REJECTED'] }, decidedAt: { gte: new Date(Date.now() - DECIDED_VISIBLE_DAYS * DAY_MS) } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, field: true, status: true, message: true, createdAt: true, decidedAt: true },
    });
    return {
      fullName: m.fullName,
      socialName: m.socialName,
      email: m.email,
      phone: m.phone,
      birthDate: dateOnlyToString(m.birthDate) as string,
      cpfMasked: m.cpf ? maskCpfDigits(m.cpf) : null,
      address: Object.fromEntries(ADDRESS_KEYS.map((k) => [k, m[k]])) as unknown as SiteAddressDto,
      church: {
        statusLabel: STATUS_LABEL[m.status],
        titleName: m.title?.name ?? null,
        branchName: m.branch?.name ?? null,
        registrationNumber: m.registrationNumber,
        membershipDate: dateOnlyToString(m.membershipDate),
        waterBaptismDate: dateOnlyToString(m.waterBaptismDate),
      },
      changeRequests: changes.map((c) => ({
        id: c.id,
        field: c.field as ChangeField,
        status: c.status,
        message: c.status === 'REJECTED' ? c.message : null,
        createdAt: c.createdAt.toISOString(),
        decidedAt: c.decidedAt?.toISOString() ?? null,
      })),
    };
  }

  async updateContact(who: ReadySiteIdentity, dto: UpdateContactDto) {
    assertSelfService(who.member);
    if (dto.phone === undefined && dto.address === undefined) throw new BadRequestException('Informe o telefone ou o endereço.');
    await this.prisma.$transaction(async (tx) => {
      const m = await this.lockOwn(tx, who);
      const phone = dto.phone !== undefined && dto.phone !== m.phone;
      const address = !!dto.address && ADDRESS_KEYS.some((k) => dto.address![k] !== m[k]);
      if (!phone && !address) return;
      const data: Prisma.MemberUncheckedUpdateInput = {
        ...(phone ? { phone: dto.phone, ...(dto.phone === null ? { phoneIsWhatsapp: false } : {}) } : {}),
        ...(address ? Object.fromEntries(ADDRESS_KEYS.map((k) => [k, dto.address![k]])) : {}),
      };
      await tx.member.update({ where: { id: m.id }, data });
      await this.timeline.add(tx, who.tenant.id, m.id, SITE_ACTOR, {
        kind: 'SITE_CONTACT',
        title: phone && address ? 'Telefone e endereço atualizados' : phone ? 'Telefone atualizado' : 'Endereço atualizado',
        meta: { phone, address },
      });
      await this.audit.record(
        {
          tenantId: who.tenant.id, actor: SITE_ACTOR, module: MODULE, entityType: 'Member', entityId: m.id, action: 'UPDATE',
          meta: { fields: Object.keys(data), site: true },
        },
        tx,
      );
    });
    return this.profile(who);
  }

  async createChange(who: ReadySiteIdentity, dto: CreateChangeRequestDto) {
    assertSelfService(who.member);
    const value = await this.checkedValue(dto);
    return this.prisma.$transaction(async (tx) => {
      const m = await this.lockOwn(tx, who);
      const current = fieldValue(m, dto.field);
      const same = dto.field === 'email' ? normalizeEmail(current) === normalizeEmail(value) : (current ?? null) === value;
      if (same) throw new ConflictException({ code: 'NO_CHANGE', message: 'O valor informado é igual ao do cadastro.' });
      await cancelPendingChanges(tx, who.tenant.id, m.id, dto.field);
      const r = await tx.memberChangeRequest.create({
        data: { tenantId: who.tenant.id, memberId: m.id, field: dto.field, previousValue: current, requestedValue: value },
      });
      return { id: r.id, field: dto.field, status: 'PENDING' as const, createdAt: r.createdAt.toISOString() };
    });
  }

  async cancelChange(who: ReadySiteIdentity, id: string): Promise<void> {
    assertSelfService(who.member);
    const where = { id, tenantId: who.tenant.id, memberId: who.member.id };
    if (!(await this.prisma.memberChangeRequest.findFirst({ where, select: { id: true } }))) {
      throw new NotFoundException('Pedido não encontrado.');
    }
    const { count } = await this.prisma.memberChangeRequest.updateMany({
      where: { ...where, status: 'PENDING' },
      data: { status: 'CANCELED', previousValue: null, requestedValue: null, decidedAt: new Date() },
    });
    if (!count) throw new ConflictException({ code: 'ALREADY_DECIDED', message: 'Este pedido já foi decidido.' });
  }

  /** As mesmas regras da ficha (`UpdateMemberDto`), mais as do autoatendimento. */
  private async checkedValue({ field, value }: CreateChangeRequestDto): Promise<string | null> {
    if (value === undefined) throw new BadRequestException('Informe o novo valor.');
    const probe = plainToInstance(UpdateMemberDto, { [field]: value });
    const errors = await validate(probe);
    if (errors.length) throw new BadRequestException(errors.flatMap((e) => Object.values(e.constraints ?? {})));
    const clean = (probe[field] as string | null | undefined) ?? null;
    if (clean === null) {
      if (field !== 'socialName') throw new BadRequestException('Este campo não pode ficar vazio.');
      return null;
    }
    if (field === 'cpf') return normalizeCpf(clean);
    if (field === 'birthDate' && !isAdult(parseBirthDate(clean))) throw minorError();
    return clean;
  }

  private own(who: ReadySiteIdentity) {
    return { id: who.member.id, tenantId: who.tenant.id, legacyUserId: who.siteUserId };
  }

  /** A ficha travada e ainda ligada a esta conta: a equipe pode ter desligado durante a chamada. */
  private async lockOwn(tx: Prisma.TransactionClient, who: ReadySiteIdentity): Promise<Member> {
    await lockMember(tx, who.tenant.id, who.member.id);
    const m = await tx.member.findFirst({ where: this.own(who) });
    if (!m) throw stateError('NO_PROFILE');
    return m;
  }
}
