import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaAssetStatus, Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { mediaAccess } from '../access/media-access';
import { MEDIA_ASSET_INCLUDE } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import { LibraryActionsService } from '../library/library-actions.service';
import { MediaUploadService } from '../upload/media-upload.service';
import type { ListUploadBatchesQueryDto, ReviewUploadBatchDto, UploadBatchDto } from './upload-links.dto';

/** Teto da moderação em lote do acervo. */
const REVIEW_BLOCK = 200;
const THUMBS = 4;
/** Arquivos que têm os objetos apagados ao mesmo tempo. */
const DELETE_AT_ONCE = 10;
const INCLUDE = {
  uploadLink: { select: { id: true, title: true, collection: { select: { id: true, name: true } } } },
} as const satisfies Prisma.MediaUploadBatchInclude;
type BatchRow = Prisma.MediaUploadBatchGetPayload<{ include: typeof INCLUDE }>;
type Counts = UploadBatchDto['counts'];

const COUNT_OF: Record<MediaAssetStatus, keyof Counts> = {
  UPLOADING: 'uploading',
  PROCESSING: 'processing',
  IN_REVIEW: 'inReview',
  ACTIVE: 'approved',
  REJECTED: 'rejected',
  FAILED: 'failed',
};

const noCounts = (): Counts => ({ uploading: 0, processing: 0, inReview: 0, approved: 0, rejected: 0, failed: 0 });

/** Recebidos: moderação dos envios por link, lote a lote. */
@Injectable()
export class UploadBatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: MediaAssetsService,
    private readonly library: LibraryActionsService,
    private readonly uploads: MediaUploadService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditService,
  ) {}

  /** Só lotes com arquivo: primeiro os que esperam moderação, e em cada grupo os mais novos. */
  async list(user: AuthUser, q: ListUploadBatchesQueryDto): Promise<Paged<UploadBatchDto>> {
    const counts = await this.counts(user.tenantId, q.uploadLinkId ? { uploadLinkId: q.uploadLinkId } : {});
    const waiting = (id: string) => (counts.get(id)?.inReview ?? 0) > 0;
    const ids = [...counts.keys()].filter((id) => !q.pending || waiting(id));
    if (ids.length === 0) return toPaged<UploadBatchDto>([], 0, q);
    const rows = await this.prisma.mediaUploadBatch.findMany({
      where: { tenantId: user.tenantId, id: { in: ids } },
      select: { id: true, createdAt: true },
    });
    rows.sort((a, b) => Number(waiting(b.id)) - Number(waiting(a.id)) || b.createdAt.getTime() - a.createdAt.getTime());
    const { skip, take } = pageArgs(q);
    const order = rows.slice(skip, skip + take).map((r) => r.id);
    const page = await this.prisma.mediaUploadBatch.findMany({
      where: { tenantId: user.tenantId, id: { in: order } },
      include: INCLUDE,
    });
    page.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const items = await Promise.all(page.map((b) => this.toDto(user, b, counts.get(b.id) ?? noCounts())));
    return toPaged(items, rows.length, q);
  }

  async get(user: AuthUser, id: string): Promise<UploadBatchDto & { consentText: string }> {
    const batch = await this.findOrThrow(user, id);
    const counts = await this.counts(user.tenantId, { uploadBatchId: id });
    return { ...(await this.toDto(user, batch, counts.get(id) ?? noCounts())), consentText: batch.consentText };
  }

  /**
   * Aprova ou recusa tudo o que está em moderação, em blocos. Se um bloco falha, os anteriores valem
   * e estão na auditoria; repetir a ação termina o resto.
   */
  async review(user: AuthUser, id: string, dto: ReviewUploadBatchDto): Promise<{ updated: number }> {
    await this.findOrThrow(user, id);
    const rows = await this.prisma.mediaAsset.findMany({
      where: { ...this.files(user.tenantId, id), status: 'IN_REVIEW' },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const approve = dto.decision === 'APPROVE';
    let updated = 0;
    try {
      for (let i = 0; i < rows.length; i += REVIEW_BLOCK) {
        const ids = rows.slice(i, i + REVIEW_BLOCK).map((r) => r.id);
        // Etiquetas antes: se a aprovação falhar, repetir é seguro; ao contrário, elas se perderiam.
        if (approve && dto.tagNames?.length) await this.library.batch(user, { ids, action: 'ADD_TAGS', tagNames: dto.tagNames });
        await this.library.batch(
          user,
          approve
            ? {
                ids,
                action: 'APPROVE',
                ...(dto.collectionId ? { collectionId: dto.collectionId } : {}),
                ...(dto.usage ? { usage: dto.usage } : {}),
              }
            : { ids, action: 'REJECT', reason: dto.reason },
        );
        updated += ids.length;
      }
    } finally {
      if (updated > 0) await this.record(user, id, dto.decision, { meta: { count: updated } });
    }
    return { updated };
  }

  /**
   * Apaga o lote inteiro, para atender a um pedido de retirada. O lote fecha primeiro, para não
   * entrar mais nada; os arquivos saem em rodadas até não sobrar nenhum, porque um envio ou um
   * processamento pode terminar no meio; por último, registro (nome e contato) e auditoria juntos.
   */
  async remove(user: AuthUser, id: string): Promise<{ deleted: number }> {
    const { tenantId } = user;
    const batch = await this.findOrThrow(user, id);
    const inUse = await this.assetsInUse(tenantId, id);
    if (inUse.length > 0) {
      throw new ConflictException({ message: 'Há arquivos deste lote em uso. Nada foi apagado.', assets: inUse });
    }
    await this.prisma.mediaUploadBatch.updateMany({ where: { id, tenantId, finishedAt: null }, data: { finishedAt: new Date() } });
    const seen = new Set<string>();
    for (;;) {
      const rows = await this.prisma.mediaAsset.findMany({
        where: this.files(tenantId, id),
        select: { id: true, status: true, storageKey: true, thumbKey: true, webKey: true, watermarkKey: true },
      });
      if (rows.length === 0) break;
      rows.forEach((r) => seen.add(r.id));
      await this.removeFiles(tenantId, id, rows);
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaUploadBatch.deleteMany({ where: { id, tenantId } });
      // Outra pessoa apagou primeiro e já auditou.
      if (count === 1) await this.record(user, id, 'DELETE', { before: { senderName: batch.senderName, count: seen.size } }, tx);
    });
    return { deleted: seen.size };
  }

  /**
   * Uma rodada: cancela o que está em envio e, do resto, apaga objetos e depois linhas. A linha só sai
   * se a situação ainda é a lida: se o processamento terminou no meio, as miniaturas ficam para a próxima.
   */
  private async removeFiles(
    tenantId: string,
    batchId: string,
    rows: { id: string; status: MediaAssetStatus; storageKey: string; thumbKey: string | null; webKey: string | null; watermarkKey: string | null }[],
  ): Promise<void> {
    for (const row of rows) if (row.status === 'UPLOADING') await this.cancelOpen(tenantId, batchId, row.id);
    const done = rows.filter((r) => r.status !== 'UPLOADING');
    for (let i = 0; i < done.length; i += DELETE_AT_ONCE) {
      const keys = done.slice(i, i + DELETE_AT_ONCE).flatMap((a) => [a.storageKey, a.thumbKey, a.webKey, a.watermarkKey]);
      await Promise.all(keys.map((key) => (key ? this.storage.deletePrivateObject(key) : null)));
    }
    if (done.length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.mediaCollection.updateMany({
        where: { tenantId, coverAssetId: { in: done.map((a) => a.id) } },
        data: { coverAssetId: null },
      });
      for (const status of new Set(done.map((a) => a.status))) {
        const ids = done.filter((a) => a.status === status).map((a) => a.id);
        await tx.mediaAsset.deleteMany({ where: { tenantId, id: { in: ids }, status } });
      }
    });
  }

  /** "Usado em": anexo de pedido, arquivo de demanda ou de entrega. */
  private async assetsInUse(tenantId: string, batchId: string): Promise<{ id: string; title: string }[]> {
    const rows = await this.prisma.mediaAsset.findMany({
      where: {
        ...this.files(tenantId, batchId),
        OR: [{ requestAttachments: { some: {} } }, { taskAssets: { some: {} } }, { deliverableFiles: { some: {} } }],
      },
      select: { id: true, title: true },
    });
    return rows.map(({ id, title }) => ({ id, title }));
  }

  private async cancelOpen(tenantId: string, batchId: string, assetId: string): Promise<void> {
    try {
      await this.uploads.cancel(
        { tenantId, source: 'UPLOAD_LINK', inLibrary: true, uploadedBy: null, uploadBatchId: batchId },
        assetId,
      );
    } catch (err) {
      // Terminou ou sumiu neste instante: a releitura decide.
      if (!(err instanceof ConflictException) && !(err instanceof NotFoundException)) throw err;
    }
  }

  /** `uploadBatchId` também agrupa anexos do briefing: a origem entra sempre no filtro. */
  private files(tenantId: string, batchId: string) {
    return { tenantId, source: 'UPLOAD_LINK' as const, uploadBatchId: batchId };
  }

  private async counts(tenantId: string, filter: { uploadLinkId?: string; uploadBatchId?: string }): Promise<Map<string, Counts>> {
    const groups = await this.prisma.mediaAsset.groupBy({
      by: ['uploadBatchId', 'status'],
      where: { tenantId, source: 'UPLOAD_LINK', uploadBatchId: { not: null }, ...filter },
      _count: { _all: true },
    });
    const out = new Map<string, Counts>();
    for (const g of groups) {
      const id = g.uploadBatchId as string;
      const counts = out.get(id) ?? noCounts();
      counts[COUNT_OF[g.status]] = g._count._all;
      out.set(id, counts);
    }
    return out;
  }

  private async findOrThrow(user: AuthUser, id: string): Promise<BatchRow> {
    const batch = await this.prisma.mediaUploadBatch.findFirst({ where: { id, tenantId: user.tenantId }, include: INCLUDE });
    if (!batch) throw new NotFoundException('Envio não encontrado.');
    return batch;
  }

  private async toDto(user: AuthUser, b: BatchRow, counts: Counts): Promise<UploadBatchDto> {
    const newest = await this.prisma.mediaAsset.findMany({
      where: { ...this.files(user.tenantId, b.id), thumbKey: { not: null } },
      include: MEDIA_ASSET_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: THUMBS,
    });
    const thumbs = (await this.assets.toDtoMany(newest, user)).flatMap((a) => (a.urls.thumb ? [a.urls.thumb] : []));
    return {
      id: b.id,
      link: { id: b.uploadLink.id, title: b.uploadLink.title },
      collection: { id: b.uploadLink.collection.id, name: b.uploadLink.collection.name },
      senderName: b.senderName,
      senderContact: mediaAccess(user).isAdmin ? b.senderContact : null,
      consentAt: b.consentAt.toISOString(),
      createdAt: b.createdAt.toISOString(),
      finishedAt: b.finishedAt?.toISOString() ?? null,
      counts,
      thumbs,
    };
  }

  private record(
    user: AuthUser,
    entityId: string,
    action: string,
    log: { before?: unknown; meta?: Record<string, unknown> },
    tx?: Prisma.TransactionClient,
  ) {
    return this.audit.record(
      { tenantId: user.tenantId, actor: { id: user.userId }, module: 'media', entityType: 'MediaUploadBatch', entityId, action, ...log },
      tx,
    );
  }
}
