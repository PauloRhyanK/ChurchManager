import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateAreaDto, CreateRoleDto, UpdateAreaDto, UpdateRoleDto } from './dto/schedules.dto';
import { memberDisplayName, notFound } from './schedules.shared';

const audit = (tenantId: string, actorId: string, entityType: string, entityId: string, action: string, after?: unknown) => ({
  tenantId,
  actor: { id: actorId },
  module: 'schedules',
  entityType,
  entityId,
  action,
  after,
});

@Injectable()
export class ScaleCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditSvc: AuditService,
  ) {}

  /** Ministérios ativos com líderes, áreas e funções. */
  async ministries(tenantId: string) {
    const [ministries, areas, roles, leaders, counts] = await Promise.all([
      this.prisma.ministry.findMany({
        where: { tenantId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, description: true },
      }),
      this.prisma.scaleArea.findMany({ where: { tenantId, active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.scaleRole.findMany({ where: { tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.memberMinistry.findMany({
        where: { tenantId, isLeader: true, leftAt: null, member: { archivedAt: null } },
        select: { ministryId: true, member: { select: { id: true, fullName: true, socialName: true } } },
      }),
      this.prisma.scaleVolunteerRole.groupBy({ by: ['roleId'], where: { tenantId }, _count: { _all: true } }),
    ]);
    const volunteerCount = new Map(counts.map((c) => [c.roleId, c._count._all]));
    return {
      items: ministries.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        leaders: leaders
          .filter((l) => l.ministryId === m.id)
          .map((l) => ({ memberId: l.member.id, name: memberDisplayName(l.member) })),
        areas: areas.filter((a) => a.ministryId === m.id).map((a) => ({ id: a.id, name: a.name })),
        roles: roles
          .filter((r) => r.ministryId === m.id)
          .map((r) => ({
            id: r.id,
            name: r.name,
            areaId: r.areaId,
            instructions: r.instructions,
            isGeneric: r.isGeneric,
            active: r.active,
            volunteers: volunteerCount.get(r.id) ?? 0,
          })),
      })),
    };
  }

  private async ensureMinistry(tenantId: string, ministryId: string) {
    const m = await this.prisma.ministry.findFirst({ where: { id: ministryId, tenantId }, select: { id: true } });
    if (!m) notFound('Ministério');
  }

  private async ensureArea(tenantId: string, ministryId: string, areaId: string) {
    const a = await this.prisma.scaleArea.findFirst({ where: { id: areaId, tenantId, ministryId }, select: { id: true } });
    if (!a) throw new BadRequestException('Área inválida para este ministério.');
  }

  async createArea(tenantId: string, actorId: string, dto: CreateAreaDto) {
    await this.ensureMinistry(tenantId, dto.ministryId);
    const dup = await this.prisma.scaleArea.findFirst({
      where: { tenantId, ministryId: dto.ministryId, active: true, name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (dup) throw new BadRequestException('Já existe uma área com esse nome neste ministério.');
    const area = await this.prisma.scaleArea.create({ data: { tenantId, ministryId: dto.ministryId, name: dto.name } });
    await this.auditSvc.record(audit(tenantId, actorId, 'ScaleArea', area.id, 'CREATE', { name: area.name }));
    return { id: area.id, name: area.name };
  }

  async updateArea(tenantId: string, actorId: string, id: string, dto: UpdateAreaDto) {
    const area = await this.prisma.scaleArea.findFirst({ where: { id, tenantId } });
    if (!area) notFound('Área');
    const upd = await this.prisma.scaleArea.update({ where: { id }, data: { name: dto.name } });
    await this.auditSvc.record(audit(tenantId, actorId, 'ScaleArea', id, 'UPDATE', { name: upd.name }));
    return { id: upd.id, name: upd.name };
  }

  /** As funções da área ficam sem área (não são apagadas). */
  async deleteArea(tenantId: string, actorId: string, id: string) {
    const area = await this.prisma.scaleArea.findFirst({ where: { id, tenantId } });
    if (!area) notFound('Área');
    await this.prisma.scaleArea.delete({ where: { id } });
    await this.auditSvc.record(audit(tenantId, actorId, 'ScaleArea', id, 'DELETE'));
    return { ok: true };
  }

  async createRole(tenantId: string, actorId: string, dto: CreateRoleDto) {
    await this.ensureMinistry(tenantId, dto.ministryId);
    if (dto.areaId) await this.ensureArea(tenantId, dto.ministryId, dto.areaId);
    const dup = await this.prisma.scaleRole.findFirst({
      where: { tenantId, ministryId: dto.ministryId, active: true, name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (dup) throw new BadRequestException('Já existe uma função com esse nome neste ministério.');
    const role = await this.prisma.scaleRole.create({
      data: {
        tenantId,
        ministryId: dto.ministryId,
        areaId: dto.areaId ?? null,
        name: dto.name,
        instructions: dto.instructions ?? null,
        isGeneric: dto.isGeneric ?? false,
      },
    });
    await this.auditSvc.record(audit(tenantId, actorId, 'ScaleRole', role.id, 'CREATE', { name: role.name }));
    return { id: role.id };
  }

  async updateRole(tenantId: string, actorId: string, id: string, dto: UpdateRoleDto) {
    const role = await this.prisma.scaleRole.findFirst({ where: { id, tenantId } });
    if (!role) notFound('Função');
    if (dto.areaId) await this.ensureArea(tenantId, role.ministryId, dto.areaId);
    await this.prisma.scaleRole.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.areaId !== undefined && { areaId: dto.areaId }),
        ...(dto.instructions !== undefined && { instructions: dto.instructions }),
        ...(dto.isGeneric !== undefined && { isGeneric: dto.isGeneric }),
        ...(dto.active !== undefined && { active: dto.active }),
      },
    });
    await this.auditSvc.record(audit(tenantId, actorId, 'ScaleRole', id, 'UPDATE', dto));
    return { id };
  }

  /** Função em uso é só desativada (preserva o histórico); sem uso, é apagada. */
  async deleteRole(tenantId: string, actorId: string, id: string) {
    const role = await this.prisma.scaleRole.findFirst({ where: { id, tenantId } });
    if (!role) notFound('Função');
    const inUse =
      (await this.prisma.scaleVolunteerRole.count({ where: { roleId: id } })) +
      (await this.prisma.scaleSlot.count({ where: { roleId: id } }));
    if (inUse > 0) {
      const upcoming = await this.prisma.scaleVolunteering.count({
        where: { roleId: id, event: { startsAt: { gte: new Date() } } },
      });
      if (upcoming > 0) {
        throw new BadRequestException('Há voluntários escalados nesta função em eventos futuros. Remova-os antes.');
      }
      await this.prisma.scaleRole.update({ where: { id }, data: { active: false } });
      await this.auditSvc.record(audit(tenantId, actorId, 'ScaleRole', id, 'ARCHIVE'));
      return { ok: true, deactivated: true };
    }
    await this.prisma.scaleRole.delete({ where: { id } });
    await this.auditSvc.record(audit(tenantId, actorId, 'ScaleRole', id, 'DELETE'));
    return { ok: true, deactivated: false };
  }
}
