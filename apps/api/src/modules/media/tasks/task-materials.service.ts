import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import type { MediaAssetDto } from '../assets/media-asset.dto';
import type { AddTaskAssetsDto } from './dto/task-write.dto';
import { auditPart, lockTask } from './task-write';
import { TasksReadService } from './tasks-read.service';

const MAX_ASSETS = 50;

/** Arquivos do acervo anexados à demanda. Toda escrita devolve a lista como ficou. */
@Injectable()
export class TaskMaterialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: TasksReadService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Ignora os que já estão. Só vale arquivo da igreja, ativo e visível no acervo: um que não valha derruba o pedido
   * inteiro com 404 (D5).
   */
  async add(user: AuthUser, taskId: string, dto: AddTaskAssetsDto): Promise<MediaAssetDto[]> {
    const tenantId = user.tenantId;
    const task = await this.read.findVisibleOrThrow(user, taskId);
    await this.prisma.$transaction(async (tx) => {
      await lockTask(tx, taskId);
      const current = await tx.mediaTaskAsset.findMany({ where: { tenantId, taskId }, select: { assetId: true } });
      const attached = new Set(current.map((a) => a.assetId));
      const fresh = [...new Set(dto.assetIds)].filter((id) => !attached.has(id));
      if (fresh.length === 0) return;
      const valid = await tx.mediaAsset.count({
        where: { tenantId, id: { in: fresh }, inLibrary: true, status: 'ACTIVE', archivedAt: null },
      });
      if (valid !== fresh.length) throw new NotFoundException('Arquivo não encontrado no acervo.');
      if (attached.size + fresh.length > MAX_ASSETS) {
        throw new ConflictException(`Uma demanda pode ter no máximo ${MAX_ASSETS} materiais.`);
      }
      await tx.mediaTaskAsset.createMany({
        data: fresh.map((assetId) => ({ tenantId, taskId, assetId, addedById: user.userId })),
      });
      await auditPart(this.audit, tx, task, user.userId, { part: 'assets', op: 'add', itemId: fresh });
    });
    return this.read.materials(user, taskId);
  }

  async remove(user: AuthUser, taskId: string, assetId: string): Promise<MediaAssetDto[]> {
    const task = await this.read.findVisibleOrThrow(user, taskId);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaTaskAsset.deleteMany({ where: { tenantId: user.tenantId, taskId, assetId } });
      if (count === 0) throw new NotFoundException('Este arquivo não está na demanda.');
      await auditPart(this.audit, tx, task, user.userId, { part: 'assets', op: 'remove', itemId: assetId });
    });
    return this.read.materials(user, taskId);
  }
}
