import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type MediaPieceType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { type AuditActor, AuditService } from '../../audit/audit.service';
import { defaultPieceTypesData, type PieceTypeApprover, type PieceTypeQuestion } from './media-piece-type-defaults';
import type { CreatePieceTypeDto, PieceTypeApproverDto, PieceTypeQuestionDto, UpdatePieceTypeDto } from './media-settings.dto';
import { MediaTeamService } from './media-team.service';

const MODULE = 'media';
const ENTITY = 'MediaPieceType';
const NAME_TAKEN = 'Já existe um tipo de peça com esse nome.';

/** Só os campos da pergunta, sem `options` fora de `SELECT` (vira o JSON da coluna). */
function toQuestion(q: PieceTypeQuestionDto): PieceTypeQuestion {
  return {
    key: q.key,
    label: q.label,
    type: q.type,
    ...(q.type === 'SELECT' ? { options: [...(q.options ?? [])] } : {}),
    required: q.required,
  };
}

/** Só os campos do aprovador, com `userId` apenas em `USER`. */
function toApprover(a: PieceTypeApproverDto): PieceTypeApprover {
  return a.type === 'USER' ? { type: a.type, userId: a.userId } : { type: a.type };
}

function rethrowNameTaken(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    throw new ConflictException(NAME_TAKEN);
  }
  throw e;
}

@Injectable()
export class MediaPieceTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly team: MediaTeamService,
  ) {}

  /** Todos os tipos da igreja, na ordem. Igreja sem nenhum ganha os seis padrões. */
  async list(tenantId: string): Promise<MediaPieceType[]> {
    const types = await this.findAll(tenantId);
    if (types.length > 0) return types;
    await this.prisma.mediaPieceType.createMany({ data: defaultPieceTypesData(tenantId), skipDuplicates: true });
    return this.findAll(tenantId);
  }

  async getOrThrow(tenantId: string, id: string): Promise<MediaPieceType> {
    const type = await this.prisma.mediaPieceType.findFirst({ where: { id, tenantId } });
    if (!type) throw new NotFoundException('Tipo de peça não encontrado.');
    return type;
  }

  async create(tenantId: string, actor: AuditActor, dto: CreatePieceTypeDto): Promise<MediaPieceType> {
    await this.assertNameFree(tenantId, dto.name);
    await this.assertApproversInTeam(tenantId, dto.approvalChain);
    const last = await this.prisma.mediaPieceType.findFirst({
      where: { tenantId },
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.mediaPieceType.create({
          data: { tenantId, name: dto.name, ...this.toData(dto), sortOrder: (last?.sortOrder ?? -1) + 1 },
        });
        await this.audit.record(
          { tenantId, actor, module: MODULE, entityType: ENTITY, entityId: created.id, action: 'CREATE', after: created },
          tx,
        );
        return created;
      });
    } catch (e) {
      rethrowNameTaken(e);
    }
  }

  async update(tenantId: string, actor: AuditActor, id: string, dto: UpdatePieceTypeDto): Promise<MediaPieceType> {
    const before = await this.getOrThrow(tenantId, id);
    if (dto.name !== undefined) await this.assertNameFree(tenantId, dto.name, id);
    await this.assertApproversInTeam(tenantId, dto.approvalChain);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.mediaPieceType.update({
          where: { id },
          data: { ...(dto.name !== undefined ? { name: dto.name } : {}), ...this.toData(dto) },
        });
        await this.audit.record(
          { tenantId, actor, module: MODULE, entityType: ENTITY, entityId: id, action: 'UPDATE', before, after: updated },
          tx,
        );
        return updated;
      });
    } catch (e) {
      rethrowNameTaken(e);
    }
  }

  /** Só apaga tipo nunca usado; usado em pedido ou demanda, 409 pedindo para desativar. */
  async remove(tenantId: string, actor: AuditActor, id: string): Promise<{ ok: true }> {
    const before = await this.getOrThrow(tenantId, id);
    const [items, tasks] = await Promise.all([
      this.prisma.mediaRequestItem.count({ where: { tenantId, pieceTypeId: id } }),
      this.prisma.mediaTask.count({ where: { tenantId, pieceTypeId: id } }),
    ]);
    const used = () => new ConflictException('Este tipo já foi usado. Desative em vez de apagar.');
    if (items > 0 || tasks > 0) throw used();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.mediaPieceType.delete({ where: { id } });
        await this.audit.record(
          { tenantId, actor, module: MODULE, entityType: ENTITY, entityId: id, action: 'DELETE', before },
          tx,
        );
      });
    } catch (e) {
      // Peça de pedido criada entre a contagem e o delete: a chave estrangeira (Restrict) recusa.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') throw used();
      throw e;
    }
    return { ok: true };
  }

  /** `ids` tem de ser exatamente os tipos da igreja; `sortOrder` vira a posição na lista. */
  async reorder(tenantId: string, actor: AuditActor, ids: string[]): Promise<MediaPieceType[]> {
    const current = await this.findAll(tenantId);
    const known = new Set(current.map((t) => t.id));
    if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new BadRequestException(['ids deve listar exatamente os tipos de peça da igreja']);
    }
    const sortOrderOf = new Map(current.map((t) => [t.id, t.sortOrder]));
    await this.prisma.$transaction(async (tx) => {
      for (const [sortOrder, id] of ids.entries()) {
        if (sortOrderOf.get(id) !== sortOrder) {
          await tx.mediaPieceType.update({ where: { id }, data: { sortOrder } });
        }
      }
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: ENTITY,
          entityId: tenantId,
          action: 'UPDATE',
          before: { ids: current.map((t) => t.id) },
          after: { ids },
          meta: { reorder: true },
        },
        tx,
      );
    });
    return this.findAll(tenantId);
  }

  private findAll(tenantId: string): Promise<MediaPieceType[]> {
    return this.prisma.mediaPieceType.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  /** Nome repetido na igreja, sem diferenciar maiúsculas (a trava do banco cobre a corrida). */
  private async assertNameFree(tenantId: string, name: string, exceptId?: string): Promise<void> {
    const taken = await this.prisma.mediaPieceType.findFirst({
      where: {
        tenantId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException(NAME_TAKEN);
  }

  private async assertApproversInTeam(tenantId: string, chain: PieceTypeApproverDto[] | undefined): Promise<void> {
    for (const [n, step] of (chain ?? []).entries()) {
      if (step.type !== 'USER') continue;
      if (!step.userId || !(await this.team.has(tenantId, step.userId))) {
        throw new BadRequestException([`approvalChain.${n}.userId deve ser alguém da equipe de mídia`]);
      }
    }
  }

  /** Campos do corpo além de `name`; ausente não muda. */
  private toData(dto: UpdatePieceTypeDto | CreatePieceTypeDto) {
    return {
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.minLeadDays !== undefined ? { minLeadDays: dto.minLeadDays } : {}),
      ...(dto.extraQuestions !== undefined ? { extraQuestions: dto.extraQuestions.map(toQuestion) } : {}),
      ...(dto.defaultChecklist !== undefined ? { defaultChecklist: [...dto.defaultChecklist] } : {}),
      ...(dto.approvalChain !== undefined ? { approvalChain: dto.approvalChain.map(toApprover) } : {}),
      ...(dto.showInBriefing !== undefined ? { showInBriefing: dto.showInBriefing } : {}),
      ...(dto.active !== undefined ? { active: dto.active } : {}),
    };
  }
}
