import { Injectable } from '@nestjs/common';
import type { MediaAssetKind, MediaTask, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MediaCollectionsService } from '../library/media-collections.service';
import { UNAPPROVED_KEEP_DAYS } from './approval-rules';
import { AssetEraser } from './asset-eraser';

const DAY_MS = 86_400_000;
const PURGE_BATCH = 200;
const COLLECTION_NAME_MAX = 120;

/** Imagem e PDF aprovados são arte; vídeo e áudio pelo formato; o resto fica com o tipo que tinha. */
export function libraryKindFor(contentType: string, current: MediaAssetKind): MediaAssetKind {
  if (contentType.startsWith('image/') || contentType === 'application/pdf') return 'ARTWORK';
  if (contentType.startsWith('video/')) return 'VIDEO';
  if (contentType.startsWith('audio/')) return 'AUDIO';
  return current;
}

export function taskCollectionName(number: number, title: string): string {
  return `${number} · ${title}`.slice(0, COLLECTION_NAME_MAX);
}

/** O que acontece no acervo quando uma versão é aprovada, e a limpeza do que não foi. */
@Injectable()
export class ApprovalLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collections: MediaCollectionsService,
    private readonly eraser: AssetEraser,
  ) {}

  /** A coleção da demanda, dentro de "Demandas". Abre transação própria: chamar antes da transação. Pode repetir. */
  async prepare(task: { id: string; tenantId: string; number: number; title: string }): Promise<string> {
    const root = await this.collections.ensureSystemCollection(task.tenantId, { type: 'TASK', name: 'Demandas' });
    const own = await this.collections.ensureSystemCollection(task.tenantId, {
      type: 'TASK',
      name: taskCollectionName(task.number, task.title),
      parentId: root.id,
      refId: task.id,
    });
    return own.id;
  }

  /** Os arquivos da versão entram no acervo prontos para publicar; os aprovados antes são arquivados. */
  async enter(
    tx: Prisma.TransactionClient,
    input: { task: MediaTask; deliverableId: string; collectionId: string; now: Date },
  ): Promise<void> {
    const { task, deliverableId, collectionId, now } = input;
    const { tenantId } = task;
    for (const asset of await this.assetsOf(tx, tenantId, [deliverableId])) {
      await tx.mediaAsset.updateMany({
        where: { id: asset.id, tenantId },
        data: {
          inLibrary: true,
          collectionId,
          usage: 'PUBLISHABLE',
          kind: libraryKindFor(asset.contentType, asset.kind),
          ministryId: task.ministryId,
          eventId: task.eventId,
        },
      });
    }
    const before = await tx.mediaDeliverable.findMany({
      where: { tenantId, taskId: task.id, id: { not: deliverableId }, finalDecision: { in: ['APPROVED', 'APPROVED_WITH_NOTES'] } },
      select: { id: true },
    });
    const replaced = await this.assetsOf(tx, tenantId, before.map((v) => v.id));
    if (replaced.length > 0) {
      await tx.mediaAsset.updateMany({
        where: { id: { in: replaced.map((a) => a.id) }, tenantId, archivedAt: null },
        data: { archivedAt: now },
      });
    }
    await tx.mediaTask.updateMany({ where: { id: task.id, tenantId }, data: { collectionId } });
  }

  /** Apaga arquivo que nunca entrou no acervo, de demanda publicada ou cancelada há mais de 90 dias. */
  async purgeUnapproved(now: Date = new Date(), limit: number = PURGE_BATCH): Promise<number> {
    const before = new Date(now.getTime() - UNAPPROVED_KEEP_DAYS * DAY_MS);
    const candidates = await this.prisma.mediaAsset.findMany({
      where: { source: 'TASK', inLibrary: false, createdAt: { lt: before } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, tenantId: true, uploadBatchId: true },
    });
    if (candidates.length === 0) return 0;
    const taskIds = [...new Set(candidates.flatMap((a) => a.uploadBatchId ?? []))];
    const closed = await this.prisma.mediaTask.findMany({
      where: { id: { in: taskIds }, OR: [{ publishedAt: { lt: before } }, { canceledAt: { lt: before } }] },
      select: { id: true },
    });
    const done = new Set(closed.map((t) => t.id));
    const expired = candidates.filter((a) => a.uploadBatchId && done.has(a.uploadBatchId)).slice(0, limit);
    let purged = 0;
    for (const tenantId of new Set(expired.map((a) => a.tenantId))) {
      const ids = expired.filter((a) => a.tenantId === tenantId).map((a) => a.id);
      await this.prisma.mediaDeliverableFile.deleteMany({ where: { tenantId, assetId: { in: ids } } });
      purged += await this.eraser.erase(tenantId, ids);
    }
    return purged;
  }

  private async assetsOf(tx: Prisma.TransactionClient, tenantId: string, deliverableIds: string[]) {
    const files = await tx.mediaDeliverableFile.findMany({
      where: { tenantId, deliverableId: { in: deliverableIds } },
      select: { assetId: true },
    });
    return tx.mediaAsset.findMany({
      where: { tenantId, id: { in: files.map((f) => f.assetId) } },
      select: { id: true, contentType: true, kind: true },
    });
  }
}
