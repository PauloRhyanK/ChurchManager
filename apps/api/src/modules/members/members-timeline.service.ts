import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PageQueryDto, pageArgs, toPaged } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateTimelineNoteDto } from './dto/member.dto';
import { Actor, MODULE, parseDateOnly } from './members.shared';

export interface TimelineInput {
  kind: string;
  title: string;
  description?: string;
  occurredAt?: Date;
  meta?: Prisma.InputJsonValue;
}

/** Usuário do painel, ou só um nome quando quem age não tem usuário (o membro, pelo site). */
export type TimelineActor = { id?: string; name?: string };

@Injectable()
export class MembersTimelineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Grava um evento na linha do tempo, dentro da transação de quem chama. */
  async add(tx: Prisma.TransactionClient, tenantId: string, memberId: string, actor: TimelineActor | null, input: TimelineInput) {
    let name: string | null = actor?.name ?? null;
    if (!name && actor?.id) {
      const u = await tx.adminUser.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
      name = u?.name || u?.email || null;
    }
    await tx.memberTimelineEvent.create({
      data: {
        tenantId,
        memberId,
        kind: input.kind,
        title: input.title,
        description: input.description ?? null,
        occurredAt: input.occurredAt ?? new Date(),
        meta: input.meta,
        createdById: actor?.id ?? null,
        createdByName: name,
      },
    });
  }

  async list(tenantId: string, memberId: string, q: PageQueryDto) {
    await this.assertMember(tenantId, memberId);
    const where = { tenantId, memberId };
    const [items, total] = await Promise.all([
      this.prisma.memberTimelineEvent.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
        ...pageArgs(q),
        select: {
          id: true,
          kind: true,
          title: true,
          description: true,
          occurredAt: true,
          createdByName: true,
        },
      }),
      this.prisma.memberTimelineEvent.count({ where }),
    ]);
    return toPaged(items, total, q);
  }

  async addNote(tenantId: string, actor: Actor, memberId: string, dto: CreateTimelineNoteDto) {
    await this.assertMember(tenantId, memberId);
    await this.prisma.$transaction(async (tx) => {
      await this.add(tx, tenantId, memberId, actor, {
        kind: 'NOTE',
        title: dto.title,
        description: dto.description ?? undefined,
        occurredAt: dto.date ? (parseDateOnly(dto.date) as Date) : undefined,
      });
      await this.audit.record(
        { tenantId, actor, module: MODULE, entityType: 'Member', entityId: memberId, action: 'UPDATE', meta: { note: true } },
        tx,
      );
    });
    return { ok: true };
  }

  private async assertMember(tenantId: string, id: string) {
    const m = await this.prisma.member.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
  }
}
