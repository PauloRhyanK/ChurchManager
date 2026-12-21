import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { MediaAssetSource, MediaAssetStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { isSuperRole, levelSatisfies } from '../../access/permissions';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { mediaAccess } from '../access/media-access';
import { MEDIA_MISSING_OBJECT_MESSAGE } from '../processing/process-asset.handler';
import { MEDIA_JOB_PROCESS_ASSET } from '../upload/media-upload.types';
import { MediaJobsService } from '../worker/media-jobs.service';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto, type MediaAssetRow } from './media-asset.dto';

const NOT_FOUND = 'Arquivo não encontrado.';
const CANNOT_REPROCESS = 'Este arquivo não pode ser reprocessado agora.';
const REPROCESSABLE: MediaAssetStatus[] = ['FAILED', 'ACTIVE'];

export type MediaAssetStatusItem = {
  id: string;
  status: MediaAssetStatus;
  thumbUrl: string | null;
  processingError: string | null;
};

/** Nível `VIEW` (ou mais) no módulo; administradores passam sempre. */
function canView(user: AuthUser | null, module: PermissionModule): boolean {
  if (!user) return false;
  return isSuperRole(user.role) || levelSatisfies(user.permissions?.[module], PermissionLevel.VIEW);
}

/** Foto de culto que ainda não virou destaque: só fotos e coordenação a veem. */
function canSeeAsset(user: AuthUser, asset: { inLibrary: boolean; source: MediaAssetSource }): boolean {
  if (asset.inLibrary || asset.source !== 'ALBUM') return true;
  return canView(user, PermissionModule.MEDIA_PHOTOS) || canView(user, PermissionModule.MEDIA_ADMIN);
}

/** Leitura do arquivo no formato de resposta da Mídia, situação do processamento e reprocessar. */
@Injectable()
export class MediaAssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly jobs: MediaJobsService,
    private readonly audit: AuditService,
  ) {}

  async toDto(asset: MediaAssetRow, viewer: AuthUser | null): Promise<MediaAssetDto> {
    // Restrito só para a coordenação: a versão web nem chega a ser assinada.
    const hideWeb = asset.usage === 'RESTRICTED' && !(viewer && mediaAccess(viewer).isAdmin);
    const [thumb, web] = await Promise.all([this.signed(asset.thumbKey), hideWeb ? null : this.signed(asset.webKey)]);
    const tags = asset.tags
      .map((t) => ({ id: t.tag.id, name: t.tag.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return {
      id: asset.id,
      kind: asset.kind,
      status: asset.status,
      usage: asset.usage,
      source: asset.source,
      title: asset.title,
      description: asset.description,
      originalName: asset.originalName,
      contentType: asset.contentType,
      sizeBytes: Number(asset.sizeBytes),
      width: asset.width,
      height: asset.height,
      durationSeconds: asset.durationSeconds,
      capturedAt: asset.capturedAt?.toISOString() ?? null,
      cameraModel: asset.cameraModel,
      collection: asset.collection ? { id: asset.collection.id, name: asset.collection.name } : null,
      tags,
      ministryId: asset.ministryId,
      eventId: asset.eventId,
      worshipServiceId: asset.worshipServiceId,
      creditName: asset.creditName,
      creditContact: canView(viewer, PermissionModule.MEDIA_ADMIN) ? asset.creditContact : null,
      uploadedBy: asset.uploadedById ? { id: asset.uploadedById, name: asset.uploadedByName ?? '' } : null,
      urls: { thumb, web },
      processingError: asset.processingError,
      createdAt: asset.createdAt.toISOString(),
      updatedAt: asset.updatedAt.toISOString(),
      archivedAt: asset.archivedAt?.toISOString() ?? null,
    };
  }

  async toDtoMany(assets: MediaAssetRow[], viewer: AuthUser | null): Promise<MediaAssetDto[]> {
    return Promise.all(assets.map((a) => this.toDto(a, viewer)));
  }

  async getForViewer(user: AuthUser, id: string): Promise<MediaAssetDto> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id, tenantId: user.tenantId },
      include: MEDIA_ASSET_INCLUDE,
    });
    if (!asset || !canSeeAsset(user, asset)) throw new NotFoundException(NOT_FOUND);
    return this.toDto(asset, user);
  }

  /** Na ordem dos ids pedidos; id de outra igreja ou que a pessoa não pode ver fica de fora. */
  async status(user: AuthUser, ids: string[]): Promise<MediaAssetStatusItem[]> {
    const rows = await this.prisma.mediaAsset.findMany({
      where: { tenantId: user.tenantId, id: { in: ids } },
      select: { id: true, status: true, thumbKey: true, processingError: true, inLibrary: true, source: true },
    });
    const byId = new Map(rows.filter((r) => canSeeAsset(user, r)).map((r) => [r.id, r]));
    const ordered = [...new Set(ids)].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
    return Promise.all(
      ordered.map(async (r) => ({
        id: r.id,
        status: r.status,
        thumbUrl: await this.signed(r.thumbKey),
        processingError: r.processingError,
      })),
    );
  }

  /** Recria o job de processamento de um arquivo `FAILED` ou `ACTIVE`. */
  async reprocess(user: AuthUser, id: string): Promise<MediaAssetDto> {
    const tenantId = user.tenantId;
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id, tenantId } });
    if (!asset) throw new NotFoundException(NOT_FOUND);
    if (!REPROCESSABLE.includes(asset.status)) throw new ConflictException(CANNOT_REPROCESS);
    // Storage fora da transação: o disco do servidor é lento.
    const head = await this.storage.headPrivateObject(asset.storageKey);
    if (!head) throw new ConflictException(MEDIA_MISSING_OBJECT_MESSAGE);
    const last = await this.prisma.mediaJob.findFirst({
      where: { tenantId, assetId: id, type: MEDIA_JOB_PROCESS_ASSET },
      orderBy: { createdAt: 'desc' },
      select: { payload: true },
    });
    // Sem job anterior (a limpeza apaga os antigos), a marca d'água segue a que o arquivo já tem.
    const payload = last ? (last.payload ?? {}) : asset.watermarkKey ? { watermark: true } : {};

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaAsset.updateMany({
        where: { id, tenantId, status: { in: REPROCESSABLE } },
        data: { status: 'PROCESSING', processingError: null },
      });
      if (count !== 1) throw new ConflictException(CANNOT_REPROCESS);
      await this.jobs.enqueue({ tenantId, type: MEDIA_JOB_PROCESS_ASSET, assetId: id, payload }, tx);
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: 'media',
          entityType: 'MediaAsset',
          entityId: id,
          action: 'REPROCESS',
          before: { status: asset.status, processingError: asset.processingError },
          after: { status: 'PROCESSING' },
        },
        tx,
      );
    });

    const fresh = await this.prisma.mediaAsset.findFirst({ where: { id, tenantId }, include: MEDIA_ASSET_INCLUDE });
    if (!fresh) throw new NotFoundException(NOT_FOUND);
    return this.toDto(fresh, user);
  }

  /** URL estável de 1 hora; sem a variante ou com falha na assinatura, `null`. */
  private async signed(key: string | null): Promise<string | null> {
    if (!key) return null;
    return this.storage.getStableSignedUrl(key).catch(() => null);
  }
}
