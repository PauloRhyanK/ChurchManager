import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ScaleRoleStatus, ScaleVolunteeringStatus } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateBlockDto, ListVolunteersQueryDto, SaveVolunteerDto } from './dto/schedules.dto';
import { ScaleSettingsService } from './scale-settings.service';
import { endOfLocalDay, localParts, memberDisplayName, notFound, startOfLocalDay } from './schedules.shared';

const ACTIVE_STATUSES: ScaleVolunteeringStatus[] = [
  ScaleVolunteeringStatus.PENDING,
  ScaleVolunteeringStatus.CONFIRMED,
  ScaleVolunteeringStatus.SWAP_REQUESTED,
  ScaleVolunteeringStatus.PRESENT,
];

export interface VolunteerRoleView {
  roleId: string;
  roleName: string;
  ministryId: string;
  status: ScaleRoleStatus;
  priority: number;
}

@Injectable()
export class ScaleVolunteersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: ScaleSettingsService,
  ) {}

  async list(tenantId: string, q: ListVolunteersQueryDto): Promise<Paged<unknown>> {
    const roleWhere: Prisma.ScaleVolunteerRoleWhereInput = {
      tenantId,
      ...(q.roleId && { roleId: q.roleId }),
      ...(q.ministryId && { role: { ministryId: q.ministryId } }),
    };
    const ids = (await this.prisma.scaleVolunteerRole.findMany({ where: roleWhere, select: { memberId: true }, distinct: ['memberId'] })).map(
      (r) => r.memberId,
    );
    const where: Prisma.MemberWhereInput = {
      tenantId,
      archivedAt: null,
      id: { in: ids },
      ...(q.q && {
        OR: [
          { fullName: { contains: q.q, mode: 'insensitive' } },
          { socialName: { contains: q.q, mode: 'insensitive' } },
        ],
      }),
    };
    const [total, members] = await Promise.all([
      this.prisma.member.count({ where }),
      this.prisma.member.findMany({
        where,
        orderBy: { fullName: 'asc' },
        ...pageArgs(q),
        select: { id: true, fullName: true, socialName: true, email: true, phone: true },
      }),
    ]);
    const memberIds = members.map((m) => m.id);
    const [roles, avail, blocks] = await Promise.all([
      this.prisma.scaleVolunteerRole.findMany({
        where: { tenantId, memberId: { in: memberIds } },
        include: { role: { select: { name: true, ministryId: true } } },
      }),
      this.prisma.scaleAvailability.groupBy({ by: ['memberId'], where: { tenantId, memberId: { in: memberIds } }, _count: { _all: true } }),
      this.prisma.scaleBlock.groupBy({
        by: ['memberId'],
        where: { tenantId, memberId: { in: memberIds }, endsAt: { gte: new Date() } },
        _count: { _all: true },
      }),
    ]);
    const items = members.map((m) => ({
      memberId: m.id,
      name: memberDisplayName(m),
      email: m.email,
      phone: m.phone,
      roles: roles
        .filter((r) => r.memberId === m.id)
        .map((r) => ({ roleId: r.roleId, roleName: r.role.name, ministryId: r.role.ministryId, status: r.status, priority: r.priority })),
      hasAvailability: avail.some((a) => a.memberId === m.id),
      upcomingBlocks: blocks.find((b) => b.memberId === m.id)?._count._all ?? 0,
    }));
    return toPaged(items, total, q);
  }

  async detail(tenantId: string, memberId: string) {
    const member = await this.prisma.member.findFirst({
      where: { id: memberId, tenantId, archivedAt: null },
      select: { id: true, fullName: true, socialName: true, email: true, phone: true },
    });
    if (!member) notFound('Pessoa');
    const [roles, availability, blocks] = await Promise.all([
      this.prisma.scaleVolunteerRole.findMany({
        where: { tenantId, memberId },
        include: { role: { select: { name: true, ministryId: true } } },
      }),
      this.prisma.scaleAvailability.findMany({ where: { tenantId, memberId }, orderBy: [{ weekday: 'asc' }] }),
      this.prisma.scaleBlock.findMany({ where: { tenantId, memberId, endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } }),
    ]);
    return {
      memberId,
      name: memberDisplayName(member),
      email: member.email,
      phone: member.phone,
      roles: roles.map(
        (r): VolunteerRoleView => ({ roleId: r.roleId, roleName: r.role.name, ministryId: r.role.ministryId, status: r.status, priority: r.priority }),
      ),
      availability: availability.map((a) => ({ weekday: a.weekday, period: a.period })),
      blocks: blocks.map((b) => this.blockView(b)),
    };
  }

  blockView(b: { id: string; startsAt: Date; endsAt: Date; reason: string | null }) {
    return { id: b.id, from: localParts(b.startsAt).date, to: localParts(b.endsAt).date, reason: b.reason };
  }

  /** Cria ou substitui funções e disponibilidade. Precisa de ao menos uma função. */
  async save(tenantId: string, actorId: string, memberId: string, dto: SaveVolunteerDto) {
    const member = await this.prisma.member.findFirst({ where: { id: memberId, tenantId, archivedAt: null }, select: { id: true } });
    if (!member) notFound('Pessoa');
    const roleIds = [...new Set(dto.roles.map((r) => r.roleId))];
    if (roleIds.length !== dto.roles.length) throw new BadRequestException('Função repetida.');
    const found = await this.prisma.scaleRole.count({ where: { tenantId, id: { in: roleIds }, active: true } });
    if (found !== roleIds.length) throw new BadRequestException('Alguma função não existe ou está desativada.');
    const dupAvail = new Set(dto.availability.map((a) => `${a.weekday}-${a.period}`));

    const upcomingLost = await this.prisma.scaleVolunteering.count({
      where: {
        tenantId,
        memberId,
        roleId: { notIn: roleIds },
        event: { startsAt: { gte: new Date() } },
      },
    });
    if (upcomingLost > 0) {
      throw new BadRequestException('Há escalas futuras nas funções que você está removendo. Retire o voluntário da escala primeiro.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.scaleVolunteerRole.deleteMany({ where: { tenantId, memberId, roleId: { notIn: roleIds } } });
      for (const r of dto.roles) {
        await tx.scaleVolunteerRole.upsert({
          where: { memberId_roleId: { memberId, roleId: r.roleId } },
          create: { tenantId, memberId, roleId: r.roleId, priority: r.priority, status: r.status },
          update: { priority: r.priority, status: r.status },
        });
      }
      await tx.scaleAvailability.deleteMany({ where: { tenantId, memberId } });
      if (dupAvail.size) {
        await tx.scaleAvailability.createMany({
          data: [...dupAvail].map((k) => {
            const [weekday, period] = k.split('-');
            return { tenantId, memberId, weekday: Number(weekday), period: period as 'MORNING' };
          }),
        });
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleVolunteer', entityId: memberId, action: 'UPDATE', after: dto },
        tx,
      );
    });
    return this.detail(tenantId, memberId);
  }

  async remove(tenantId: string, actorId: string, memberId: string) {
    const upcoming = await this.prisma.scaleVolunteering.count({
      where: { tenantId, memberId, event: { startsAt: { gte: new Date() } } },
    });
    if (upcoming > 0) throw new BadRequestException('Este voluntário tem escalas futuras. Retire-o das escalas antes.');
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleVolunteerRole.deleteMany({ where: { tenantId, memberId } });
      await tx.scaleAvailability.deleteMany({ where: { tenantId, memberId } });
      await tx.scaleBlock.deleteMany({ where: { tenantId, memberId } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleVolunteer', entityId: memberId, action: 'DELETE' },
        tx,
      );
    });
    return { ok: true };
  }

  async replaceAvailability(tenantId: string, memberId: string, items: { weekday: number; period: 'MORNING' | 'AFTERNOON' | 'EVENING' }[]) {
    const keys = new Map(items.map((i) => [`${i.weekday}-${i.period}`, i]));
    await this.prisma.$transaction([
      this.prisma.scaleAvailability.deleteMany({ where: { tenantId, memberId } }),
      this.prisma.scaleAvailability.createMany({
        data: [...keys.values()].map((i) => ({ tenantId, memberId, weekday: i.weekday, period: i.period })),
      }),
    ]);
    return { items: [...keys.values()] };
  }

  /**
   * Bloqueio de data. `checkScheduled` (voluntário bloqueando a própria agenda) recusa se já há escala
   * no período: ele precisa pedir a troca antes (regra 16).
   */
  async addBlock(tenantId: string, memberId: string, dto: CreateBlockDto, checkScheduled: boolean) {
    if (dto.to < dto.from) throw new BadRequestException('A data final não pode ser anterior à inicial.');
    const startsAt = startOfLocalDay(dto.from);
    const endsAt = endOfLocalDay(dto.to);
    if (checkScheduled) {
      const clash = await this.prisma.scaleVolunteering.findFirst({
        where: {
          tenantId,
          memberId,
          status: { in: ACTIVE_STATUSES },
          event: { startsAt: { gte: startsAt, lte: endsAt } },
        },
        include: { event: { select: { name: true, startsAt: true } } },
      });
      if (clash) {
        const d = localParts(clash.event.startsAt).date.split('-').reverse().join('/');
        throw new BadRequestException(
          `Você já está escalado(a) em "${clash.event.name}" (${d}). Peça a troca ao líder antes de bloquear essa data.`,
        );
      }
    }
    const block = await this.prisma.scaleBlock.create({
      data: { tenantId, memberId, startsAt, endsAt, reason: dto.reason ?? null },
    });
    return this.blockView(block);
  }

  async removeBlock(tenantId: string, memberId: string, blockId: string) {
    const b = await this.prisma.scaleBlock.findFirst({ where: { id: blockId, tenantId, memberId }, select: { id: true } });
    if (!b) notFound('Bloqueio');
    await this.prisma.scaleBlock.delete({ where: { id: blockId } });
    return { ok: true };
  }

  /** Para o painel: a igreja exige validação de função? (mostra o campo de status). */
  requiresValidation(tenantId: string) {
    return this.settings.tenantSettings(tenantId).then((s) => s.requireRoleValidation);
  }
}
