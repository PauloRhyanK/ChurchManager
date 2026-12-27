import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SaveTeamDto } from './dto/schedules-ops.dto';
import { ScaleGridService } from './scale-grid.service';
import { HOLDS_SLOT, memberDisplayName, notFound } from './schedules.shared';

/** Times: grupos fixos de voluntários (com função) aplicáveis de uma vez num evento. */
@Injectable()
export class ScaleTeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly grid: ScaleGridService,
  ) {}

  async list(tenantId: string, ministryId?: string) {
    const teams = await this.prisma.scaleTeam.findMany({
      where: { tenantId, active: true, ...(ministryId && { ministryId }) },
      orderBy: { name: 'asc' },
      include: { members: true },
    });
    const memberIds = [...new Set(teams.flatMap((t) => t.members.map((m) => m.memberId)))];
    const roleIds = [...new Set(teams.flatMap((t) => t.members.map((m) => m.roleId).filter((x): x is string => !!x)))];
    const [members, roles, ministries] = await Promise.all([
      memberIds.length
        ? this.prisma.member.findMany({ where: { tenantId, id: { in: memberIds } }, select: { id: true, fullName: true, socialName: true } })
        : [],
      roleIds.length ? this.prisma.scaleRole.findMany({ where: { tenantId, id: { in: roleIds } }, select: { id: true, name: true } }) : [],
      this.prisma.ministry.findMany({ where: { tenantId, id: { in: teams.map((t) => t.ministryId) } }, select: { id: true, name: true } }),
    ]);
    const mName = new Map(members.map((m) => [m.id, memberDisplayName(m)]));
    const rName = new Map(roles.map((r) => [r.id, r.name]));
    const minName = new Map(ministries.map((m) => [m.id, m.name]));
    return {
      items: teams.map((t) => ({
        id: t.id,
        ministryId: t.ministryId,
        ministryName: minName.get(t.ministryId) ?? '',
        name: t.name,
        description: t.description,
        members: t.members
          .map((m) => ({ memberId: m.memberId, name: mName.get(m.memberId) ?? 'Pessoa', roleId: m.roleId, roleName: m.roleId ? (rName.get(m.roleId) ?? null) : null }))
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      })),
    };
  }

  private async check(tenantId: string, dto: SaveTeamDto) {
    const ministry = await this.prisma.ministry.findFirst({ where: { id: dto.ministryId, tenantId }, select: { id: true } });
    if (!ministry) notFound('Ministério');
    const ids = [...new Set(dto.members.map((m) => m.memberId))];
    const found = ids.length ? await this.prisma.member.count({ where: { tenantId, archivedAt: null, id: { in: ids } } }) : 0;
    if (found !== ids.length) throw new BadRequestException('Há pessoas que não existem mais no cadastro.');
    const roleIds = [...new Set(dto.members.map((m) => m.roleId).filter((x): x is string => !!x))];
    const roles = roleIds.length ? await this.prisma.scaleRole.count({ where: { tenantId, ministryId: dto.ministryId, id: { in: roleIds } } }) : 0;
    if (roles !== roleIds.length) throw new BadRequestException('Há funções que não pertencem a este ministério.');
    const seen = new Set<string>();
    for (const m of dto.members) {
      const key = `${m.memberId}:${m.roleId ?? ''}`;
      if (seen.has(key)) throw new BadRequestException('A mesma pessoa e função aparecem duas vezes no time.');
      seen.add(key);
    }
  }

  async create(tenantId: string, actorId: string, dto: SaveTeamDto) {
    await this.check(tenantId, dto);
    const team = await this.prisma.$transaction(async (tx) => {
      const t = await tx.scaleTeam.create({
        data: {
          tenantId,
          ministryId: dto.ministryId,
          name: dto.name,
          description: dto.description ?? null,
          members: { create: dto.members.map((m) => ({ tenantId, memberId: m.memberId, roleId: m.roleId ?? null })) },
        },
      });
      await this.audit.record({ tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleTeam', entityId: t.id, action: 'CREATE', after: { name: dto.name } }, tx);
      return t;
    });
    return { id: team.id };
  }

  async update(tenantId: string, actorId: string, id: string, dto: SaveTeamDto) {
    const team = await this.prisma.scaleTeam.findFirst({ where: { id, tenantId, active: true } });
    if (!team) notFound('Time');
    await this.check(tenantId, dto);
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleTeam.update({ where: { id }, data: { ministryId: dto.ministryId, name: dto.name, description: dto.description ?? null } });
      await tx.scaleTeamMember.deleteMany({ where: { teamId: id } });
      await tx.scaleTeamMember.createMany({ data: dto.members.map((m) => ({ tenantId, teamId: id, memberId: m.memberId, roleId: m.roleId ?? null })) });
      await this.audit.record({ tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleTeam', entityId: id, action: 'UPDATE', after: { name: dto.name } }, tx);
    });
    return { id };
  }

  async remove(tenantId: string, actorId: string, id: string) {
    const team = await this.prisma.scaleTeam.findFirst({ where: { id, tenantId } });
    if (!team) notFound('Time');
    await this.prisma.scaleTeam.update({ where: { id }, data: { active: false } });
    await this.audit.record({ tenantId, actor: { id: actorId }, module: 'schedules', entityType: 'ScaleTeam', entityId: id, action: 'DELETE' });
    return { ok: true };
  }

  /** Escala o time inteiro no evento. Quem não couber (sem vaga, sem função, já escalado) volta em `skipped`. */
  async apply(tenantId: string, actorId: string, id: string, eventId: string) {
    const team = await this.prisma.scaleTeam.findFirst({ where: { id, tenantId, active: true }, include: { members: true } });
    if (!team) notFound('Time');
    const schedule = await this.prisma.scaleEventSchedule.findFirst({
      where: { tenantId, eventId, ministryId: team.ministryId },
      include: { slots: { orderBy: { sortOrder: 'asc' }, include: { _count: { select: { volunteerings: { where: HOLDS_SLOT } } } } } },
    });
    if (!schedule) throw new BadRequestException('Este evento não tem escala do ministério do time. Inclua o ministério no evento antes.');
    const myRoles = await this.prisma.scaleVolunteerRole.findMany({
      where: { tenantId, memberId: { in: team.members.map((m) => m.memberId) } },
      select: { memberId: true, roleId: true },
    });
    const names = new Map(
      (await this.prisma.member.findMany({ where: { tenantId, id: { in: team.members.map((m) => m.memberId) } }, select: { id: true, fullName: true, socialName: true } })).map((m) => [m.id, memberDisplayName(m)]),
    );
    const used = new Map(schedule.slots.map((s) => [s.id, s._count.volunteerings]));
    const added: { memberId: string; name: string; roleName: string }[] = [];
    const skipped: { memberId: string; name: string; reason: string }[] = [];
    for (const tm of team.members) {
      const name = names.get(tm.memberId) ?? 'Pessoa';
      const roles = new Set(myRoles.filter((r) => r.memberId === tm.memberId).map((r) => r.roleId));
      const candidates = schedule.slots.filter((s) => (tm.roleId ? s.roleId === tm.roleId : roles.has(s.roleId)));
      const slot = candidates.find((s) => (used.get(s.id) ?? 0) < s.maxVolunteers);
      if (!slot) {
        skipped.push({ memberId: tm.memberId, name, reason: candidates.length ? 'vaga já completa' : 'o evento não tem vaga dessa função' });
        continue;
      }
      try {
        const res = await this.grid.assign(tenantId, actorId, { slotId: slot.id, memberId: tm.memberId, confirm: true });
        if (res.ok) {
          used.set(slot.id, (used.get(slot.id) ?? 0) + 1);
          const role = await this.prisma.scaleRole.findUnique({ where: { id: slot.roleId }, select: { name: true } });
          added.push({ memberId: tm.memberId, name, roleName: role?.name ?? '' });
        }
      } catch (e) {
        skipped.push({ memberId: tm.memberId, name, reason: e instanceof BadRequestException ? String(e.message) : 'não foi possível escalar' });
      }
    }
    return { added, skipped };
  }
}
