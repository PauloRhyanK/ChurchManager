import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MemberRelationType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateRelationshipDto, ReplaceMinistriesDto } from './dto/member.dto';
import { Actor, MODULE, dateOnlyToString, parseDateOnly } from './members.shared';
import { MembersTimelineService } from './members-timeline.service';

/** Tipo do vínculo no sentido contrário. `GUARDIAN` não tem par no enum: fica só de um lado. */
const INVERSE: Partial<Record<MemberRelationType, MemberRelationType>> = {
  SPOUSE: 'SPOUSE',
  PARENT: 'CHILD',
  CHILD: 'PARENT',
  SIBLING: 'SIBLING',
  GRANDPARENT: 'GRANDCHILD',
  GRANDCHILD: 'GRANDPARENT',
  OTHER: 'OTHER',
};

@Injectable()
export class MembersFamilyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly timeline: MembersTimelineService,
  ) {}

  private async assertMember(tenantId: string, id: string) {
    const m = await this.prisma.member.findFirst({ where: { id, tenantId }, select: { id: true, fullName: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    return m;
  }

  // ---------- família ----------

  async addRelationship(tenantId: string, actor: Actor, memberId: string, dto: CreateRelationshipDto) {
    await this.assertMember(tenantId, memberId);
    if (!dto.relatedMemberId && !dto.relatedName) {
      throw new BadRequestException('Escolha uma pessoa cadastrada ou informe o nome do familiar.');
    }
    if (dto.relatedMemberId === memberId) throw new BadRequestException('Não dá para ligar a pessoa a ela mesma.');
    if (dto.relatedMemberId) {
      await this.assertMember(tenantId, dto.relatedMemberId);
      const dup = await this.prisma.memberRelationship.findFirst({
        where: { memberId, relatedMemberId: dto.relatedMemberId, type: dto.type },
      });
      if (dup) throw new ConflictException('Este vínculo já existe.');
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const rel = await tx.memberRelationship.create({
        data: {
          tenantId,
          memberId,
          type: dto.type,
          relatedMemberId: dto.relatedMemberId ?? null,
          relatedName: dto.relatedMemberId ? null : dto.relatedName,
        },
      });
      const inverse = INVERSE[dto.type];
      if (dto.relatedMemberId && inverse) {
        const has = await tx.memberRelationship.findFirst({
          where: { memberId: dto.relatedMemberId, relatedMemberId: memberId, type: inverse },
        });
        if (!has) {
          await tx.memberRelationship.create({
            data: { tenantId, memberId: dto.relatedMemberId, relatedMemberId: memberId, type: inverse },
          });
        }
      }
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'MemberRelationship',
          entityId: rel.id,
          action: 'CREATE',
          meta: { memberId, relatedMemberId: dto.relatedMemberId ?? null, type: dto.type },
        },
        tx,
      );
      return rel.id;
    });
    return { id };
  }

  async removeRelationship(tenantId: string, actor: Actor, memberId: string, relId: string) {
    const rel = await this.prisma.memberRelationship.findFirst({ where: { id: relId, memberId, tenantId } });
    if (!rel) throw new NotFoundException('Vínculo não encontrado.');
    await this.prisma.$transaction(async (tx) => {
      await tx.memberRelationship.delete({ where: { id: relId } });
      const inverse = INVERSE[rel.type];
      if (rel.relatedMemberId && inverse) {
        await tx.memberRelationship.deleteMany({
          where: { tenantId, memberId: rel.relatedMemberId, relatedMemberId: memberId, type: inverse },
        });
      }
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'MemberRelationship',
          entityId: relId,
          action: 'DELETE',
          meta: { memberId, relatedMemberId: rel.relatedMemberId, type: rel.type },
        },
        tx,
      );
    });
    return { id: relId };
  }

  // ---------- ministérios ----------

  async listMinistries(tenantId: string, memberId: string) {
    await this.assertMember(tenantId, memberId);
    const rows = await this.prisma.memberMinistry.findMany({
      where: { tenantId, memberId },
      include: { ministry: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        ministryId: r.ministryId,
        ministryName: r.ministry.name,
        roleName: r.roleName,
        isLeader: r.isLeader,
        joinedAt: dateOnlyToString(r.joinedAt),
      })),
    };
  }

  async replaceMinistries(tenantId: string, actor: Actor, memberId: string, dto: ReplaceMinistriesDto) {
    await this.assertMember(tenantId, memberId);
    const ids = dto.items.map((i) => i.ministryId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Ministério repetido na lista.');
    const ministries = await this.prisma.ministry.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true } });
    if (ministries.length !== ids.length) throw new BadRequestException('Ministério não encontrado.');
    const names = new Map(ministries.map((m) => [m.id, m.name]));
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.memberMinistry.findMany({ where: { memberId }, include: { ministry: { select: { name: true } } } });
      const beforeIds = new Set(before.map((b) => b.ministryId));
      const now = new Set(ids);
      for (const b of before) {
        if (!now.has(b.ministryId)) {
          await tx.memberMinistry.delete({ where: { id: b.id } });
          await this.timeline.add(tx, tenantId, memberId, actor, {
            kind: 'MINISTRY_LEFT',
            title: `Saiu do ministério ${b.ministry.name}`,
          });
        }
      }
      for (const item of dto.items) {
        const data = {
          roleName: item.roleName ?? null,
          isLeader: item.isLeader ?? false,
          joinedAt: parseDateOnly(item.joinedAt ?? null) ?? null,
        };
        if (beforeIds.has(item.ministryId)) {
          await tx.memberMinistry.update({
            where: { memberId_ministryId: { memberId, ministryId: item.ministryId } },
            data,
          });
        } else {
          await tx.memberMinistry.create({ data: { tenantId, memberId, ministryId: item.ministryId, ...data } });
          await this.timeline.add(tx, tenantId, memberId, actor, {
            kind: 'MINISTRY_JOINED',
            title: `Entrou no ministério ${names.get(item.ministryId)}`,
            occurredAt: data.joinedAt ?? undefined,
          });
        }
      }
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: memberId, action: 'UPDATE', meta: { fields: ['ministries'] } },
        tx,
      );
    });
    return this.listMinistries(tenantId, memberId);
  }

  // ---------- usuário do painel ----------

  async setUserLink(tenantId: string, actor: Actor, memberId: string, adminUserId: string | null) {
    await this.assertMember(tenantId, memberId);
    if (adminUserId) {
      const user = await this.prisma.adminUser.findFirst({
        where: { id: adminUserId, tenantId },
        select: { id: true, memberId: true },
      });
      if (!user) throw new NotFoundException('Usuário não encontrado nesta igreja.');
      if (user.memberId && user.memberId !== memberId) {
        throw new ConflictException('Este usuário já está ligado a outra pessoa.');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.adminUser.updateMany({ where: { tenantId, memberId }, data: { memberId: null } });
      if (adminUserId) await tx.adminUser.update({ where: { id: adminUserId }, data: { memberId } });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'Member',
          entityId: memberId,
          action: 'UPDATE',
          meta: { fields: ['userLink'], adminUserId },
        },
        tx,
      );
    });
    return { adminUserId };
  }
}
