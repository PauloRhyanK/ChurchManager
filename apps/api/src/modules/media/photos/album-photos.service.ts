import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MediaAlbum, MediaAlbumStatus, Prisma } from '@prisma/client';
import type { Paged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MediaAssetsService } from '../assets/media-assets.service';
import { mediaAccess } from '../access/media-access';
import { MediaUploadService } from '../upload/media-upload.service';
import { MEDIA_JOB_PROCESS_ASSET } from '../upload/media-upload.types';
import { MediaJobsService } from '../worker/media-jobs.service';
import { findAssetsInUse } from './album-asset-usage';
import { AlbumCollectionService } from './album-collection.service';
import { lockAlbum } from './album-lock';
import { AlbumPhotoEraser } from './album-photo-eraser.service';
import { ALBUM_PHOTO_ORDER, assertPhotoAction, CURATION_STATUSES, notAllowedIn, photoViewWhere } from './album-rules';
import { PHOTO_INCLUDE, type AlbumPhotoAction, type MediaAlbumPhotoDto, type PhotoWithAsset } from './album.types';
import { AlbumsService } from './albums.service';
import type { AlbumPhotosQueryDto, PhotosBatchDto } from './dto/photos.dto';
import { FacePurgeService } from './faces/face-purge.service';
import { PersonMatchesService } from './faces/person-matches.service';
import { MediaPhotoPackagesService } from './offer/media-photo-packages.service';
import { ALBUM_PHOTOS_PAGE_SIZE, ALBUM_TX, JOB_CLOSE_ALBUM, JOB_REWATERMARK } from './photos.constants';

export type BatchContext = {
  album: MediaAlbum;
  photos: PhotoWithAsset[];
  /** Sem `id`: quem pediu foi a própria pessoa, pelo site. */
  actor: { id: string | null; name: string };
  dto: PhotosBatchDto;
  /** Pode apagar foto de álbum publicado e decidir pedidos de retirada. */
  isAdmin?: boolean;
};

const STALE_SELECTION = 'Alguma foto não está mais no álbum. Recarregue a seleção.';
const NO_REQUEST = { removalRequestedAt: null, removalRequestedById: null, removalNote: null };
const NOT_FAILED = 'Só dá para tentar de novo uma foto que falhou.';
/** Jobs postos na fila ao mesmo tempo em "refazer marca d'água". */
const ENQUEUE_PARALLEL = 10;

const ids = (photos: PhotoWithAsset[]) => photos.map((p) => p.id);
const assetIds = (photos: PhotoWithAsset[]) => photos.map((p) => p.assetId);
const names = (photos: PhotoWithAsset[]) => {
  const shown = photos.slice(0, 3).map((p) => p.asset.originalName);
  return shown.join(', ') + (photos.length > shown.length ? ` e mais ${photos.length - shown.length}` : '');
};

/** Fotos do álbum: lista, curadoria em lote (tudo ou nada), tentar de novo e refazer a marca d'água. */
@Injectable()
export class AlbumPhotosService {
  private readonly logger = new Logger(AlbumPhotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly albums: AlbumsService,
    private readonly assets: MediaAssetsService,
    private readonly collections: AlbumCollectionService,
    private readonly eraser: AlbumPhotoEraser,
    private readonly storage: PrivateStorageService,
    private readonly jobs: MediaJobsService,
    private readonly audit: AuditService,
    private readonly uploads: MediaUploadService,
    private readonly purge: FacePurgeService,
    private readonly matches: PersonMatchesService,
    private readonly packages: MediaPhotoPackagesService,
  ) {}

  async list(user: AuthUser, albumId: string, q: AlbumPhotosQueryDto): Promise<Paged<MediaAlbumPhotoDto>> {
    const { tenantId } = user;
    await this.albums.loadOrThrow(tenantId, albumId);
    const page = q.page ?? 1;
    const limit = q.limit ?? ALBUM_PHOTOS_PAGE_SIZE;
    const view = photoViewWhere(albumId, q.view ?? 'all');
    const where: Prisma.MediaAlbumPhotoWhereInput = {
      tenantId,
      ...view,
      ...(q.uploadedById ? { asset: { ...(view.asset as Prisma.MediaAssetWhereInput), uploadedById: q.uploadedById } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mediaAlbumPhoto.findMany({
        where,
        include: PHOTO_INCLUDE,
        orderBy: ALBUM_PHOTO_ORDER,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.mediaAlbumPhoto.count({ where }),
    ]);
    return { items: await this.toPhotoDtos(rows, user), page, limit, total };
  }

  async toPhotoDtos(photos: PhotoWithAsset[], user: AuthUser): Promise<MediaAlbumPhotoDto[]> {
    const [assets, counts, requesters] = await Promise.all([
      this.assets.toDtoMany(
        photos.map((p) => p.asset),
        user,
      ),
      this.matches.photoCounts(user.tenantId, ids(photos)),
      this.requesters(user.tenantId, photos),
    ]);
    return Promise.all(
      photos.map(async (p, i) => ({
        id: p.id,
        highlight: p.highlight,
        excluded: p.excluded,
        excludeReason: p.excludeReason,
        autoExcluded: p.autoExcluded,
        ...counts.get(p.id)!,
        curatedBy: p.curatedById ? { id: p.curatedById, name: p.curatedByName ?? '' } : null,
        curatedAt: p.curatedAt?.toISOString() ?? null,
        removalRequest: p.removalRequestedAt
          ? { at: p.removalRequestedAt.toISOString(), by: requesters.get(p.removalRequestedById ?? '') ?? null, note: p.removalNote }
          : null,
        watermarkUrl: p.asset.watermarkKey
          ? await this.storage.getStableSignedUrl(p.asset.watermarkKey).catch(() => null)
          : null,
        asset: assets[i],
      })),
    );
  }

  /** Nome de quem pediu a retirada, pela ficha. */
  private async requesters(tenantId: string, photos: PhotoWithAsset[]): Promise<Map<string, string>> {
    const wanted = photos.flatMap((p) => (p.removalRequestedAt && p.removalRequestedById ? [p.removalRequestedById] : []));
    if (wanted.length === 0) return new Map();
    const rows = await this.prisma.member.findMany({ where: { tenantId, id: { in: wanted } }, select: { id: true, fullName: true, socialName: true } });
    return new Map(rows.map((m) => [m.id, m.socialName || m.fullName]));
  }

  /** `updated` = fotos cujo estado mudou. Um id que não é mais do álbum derruba o lote inteiro. */
  async batch(user: AuthUser, albumId: string, dto: PhotosBatchDto): Promise<{ updated: number }> {
    const { tenantId } = user;
    const album = await this.albums.loadOrThrow(tenantId, albumId);
    const { isAdmin } = mediaAccess(user);
    const photos = await this.prisma.mediaAlbumPhoto.findMany({
      where: { id: { in: dto.ids }, albumId, tenantId },
      include: PHOTO_INCLUDE,
    });
    if (photos.length !== dto.ids.length) throw new NotFoundException(STALE_SELECTION);
    const ctx: BatchContext = { album, photos, actor: await this.uploads.uploader(user), dto, isAdmin };
    this.assertAllowed(ctx, album.status);
    try {
      return { updated: await this.apply(ctx) };
    } finally {
      // Tirar da oferta fica para a rotina: desfeito em seguida, o pacote, o PIX e o aviso continuam os mesmos.
      if (album.status === 'PUBLISHED' && dto.action !== 'EXCLUDE') {
        await this.packages.syncAlbum(tenantId, albumId).catch((err: Error) => this.logger.error(`Pacotes do álbum ${albumId}: ${err.message}`));
      }
    }
  }

  private assertAllowed({ dto, isAdmin, photos }: BatchContext, status: MediaAlbumStatus): void {
    assertPhotoAction(dto.action, { isAdmin: !!isAdmin }, status, photos.every((p) => !!p.removalRequestedAt));
  }

  private apply(ctx: BatchContext): Promise<number> {
    switch (ctx.dto.action) {
      case 'HIGHLIGHT':
        return this.applyHighlight(ctx);
      case 'UNHIGHLIGHT':
        return this.applyUnhighlight(ctx);
      case 'EXCLUDE':
        return this.applyExclude(ctx);
      case 'RESTORE':
        return this.applyRestore(ctx);
      case 'DELETE':
        return this.applyDelete(ctx);
    }
  }

  /** Entra no acervo, na coleção do álbum, como "só interno". */
  async applyHighlight(ctx: BatchContext): Promise<number> {
    if (ctx.photos.some((p) => p.asset.status !== 'ACTIVE')) {
      throw new ConflictException('Só dá para destacar foto já processada.');
    }
    const changed = ctx.photos.filter((p) => !p.highlight);
    if (changed.length === 0) return 0;
    const collectionId = await this.collections.ensure(ctx.album);
    return this.curate(ctx, changed, { highlight: true }, async (tx) => {
      const { count } = await tx.mediaAsset.updateMany({
        where: { id: { in: assetIds(changed) }, tenantId: ctx.album.tenantId, status: 'ACTIVE' },
        data: { inLibrary: true, collectionId, usage: 'INTERNAL', archivedAt: null },
      });
      if (count !== changed.length) throw new NotFoundException(STALE_SELECTION);
    });
  }

  /** Sai do acervo. Em uso numa demanda, 409. */
  async applyUnhighlight(ctx: BatchContext): Promise<number> {
    const { tenantId } = ctx.album;
    const changed = ctx.photos.filter((p) => p.highlight);
    return this.curate(ctx, changed, { highlight: false }, async (tx, status) => {
      const changedAssets = assetIds(changed);
      const used = new Set(await findAssetsInUse(tx, tenantId, changedAssets));
      if (used.size > 0) {
        const inUse = changed.filter((p) => used.has(p.assetId));
        throw new ConflictException(`Em uso numa demanda: ${names(inUse)}. Tire de lá antes.`);
      }
      await tx.mediaAsset.updateMany({ where: { id: { in: changedAssets }, tenantId }, data: { inLibrary: false, collectionId: null } });
      // A capa de uma coleção é vista por quem só tem o acervo.
      await tx.mediaCollection.updateMany({ where: { tenantId, coverAssetId: { in: changedAssets } }, data: { coverAssetId: null } });
      // Encerrado, o que não é destaque nem foi entregue é apagado.
      if (status === 'CLOSED') await this.jobs.enqueue({ tenantId, type: JOB_CLOSE_ALBUM, payload: { albumId: ctx.album.id } }, tx);
    });
  }

  /**
   * Fora da oferta não mexe no destaque: a foto pode estar no acervo e fora da oferta. Com o álbum
   * publicado, as ligações ficam, para a foto voltar às mesmas pessoas; menor de idade nunca fica.
   * Um pedido de retirada da foto está atendido.
   */
  async applyExclude(ctx: BatchContext, also?: (tx: Prisma.TransactionClient) => Promise<void>): Promise<number> {
    const { reason } = ctx.dto;
    if (!reason) throw new BadRequestException('Escolha o motivo.');
    const changed = ctx.photos.filter((p) => !p.excluded || p.excludeReason !== reason || p.removalRequestedAt);
    return this.curate(ctx, changed, { excluded: true, excludeReason: reason, ...NO_REQUEST }, async (tx, status) => {
      if (reason === 'MINOR' || status !== 'PUBLISHED') await this.forgetFaces(tx, ctx.album, changed);
      await also?.(tx);
    });
  }

  async applyRestore(ctx: BatchContext): Promise<number> {
    const changed = ctx.photos.filter((p) => p.excluded || p.removalRequestedAt);
    return this.curate(ctx, changed, { excluded: false, excludeReason: null, ...NO_REQUEST }, async (tx) => {
      // A equipe decidiu: o reconhecimento não tira de novo a que ele tinha tirado.
      await tx.mediaAlbumPhoto.updateMany({
        where: { id: { in: ids(changed) }, albumId: ctx.album.id, tenantId: ctx.album.tenantId, autoExcluded: true },
        data: { autoExcluded: false, minorOverride: true },
      });
    });
  }

  /** Tira do álbum e do bucket. Se o storage falha no meio, o registro diz quantas saíram. */
  async applyDelete(ctx: BatchContext): Promise<number> {
    const { album } = ctx;
    if (ctx.photos.some((p) => p.highlight)) throw new ConflictException('Tire o destaque antes de apagar.');
    await this.prisma.$transaction(async (tx) => {
      const { status } = await lockAlbum(tx, album.tenantId, album.id);
      this.assertAllowed(ctx, status);
      await this.forgetFaces(tx, album, ctx.photos);
    }, ALBUM_TX);
    const erased: string[] = [];
    try {
      await this.eraser.erase(ctx.photos, (p) => erased.push(p.id));
    } finally {
      if (erased.length > 0) {
        await this.prisma.mediaAlbum.updateMany({
          where: { id: album.id, tenantId: album.tenantId, coverPhotoId: { in: erased } },
          data: { coverPhotoId: null },
        });
        await this.record(ctx, 'DELETE_PHOTOS', { count: erased.length });
      }
    }
    return erased.length;
  }

  /** Rostos e ligações somem agora; do índice do motor, pela fila. */
  private async forgetFaces(tx: Prisma.TransactionClient, album: MediaAlbum, photos: PhotoWithAsset[]): Promise<void> {
    const engineFaceIds = await this.purge.detachPhotos(tx, album.tenantId, album.id, ids(photos));
    await this.purge.enqueueUnindex(album.tenantId, album.id, engineFaceIds, tx);
  }

  /** Foto que falhou volta à fila, com marca d'água. */
  async reprocess(user: AuthUser, albumId: string, photoId: string): Promise<MediaAlbumPhotoDto> {
    const { tenantId } = user;
    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      if (!CURATION_STATUSES.DELETE.includes(album.status)) throw notAllowedIn(album.status);
      const photo = await tx.mediaAlbumPhoto.findFirst({
        where: { id: photoId, albumId, tenantId },
        select: { assetId: true },
      });
      if (!photo) throw new NotFoundException('Foto não encontrada.');
      const { count } = await tx.mediaAsset.updateMany({
        where: { id: photo.assetId, tenantId, status: 'FAILED' },
        data: { status: 'PROCESSING', processingError: null },
      });
      if (count !== 1) throw new ConflictException(NOT_FAILED);
      await this.jobs.enqueue(
        { tenantId, type: MEDIA_JOB_PROCESS_ASSET, assetId: photo.assetId, payload: { watermark: true } },
        tx,
      );
    }, ALBUM_TX);
    const fresh = await this.prisma.mediaAlbumPhoto.findFirst({ where: { id: photoId, albumId, tenantId }, include: PHOTO_INCLUDE });
    if (!fresh) throw new NotFoundException('Foto não encontrada.');
    return (await this.toPhotoDtos([fresh], user))[0];
  }

  /** Um job por foto ativa. Foto que já espera na fila não entra de novo. */
  async rewatermark(user: AuthUser, albumId: string): Promise<{ queued: number }> {
    const { tenantId } = user;
    const album = await this.albums.loadOrThrow(tenantId, albumId);
    if (album.status === 'CLOSED') throw notAllowedIn(album.status);
    const photos = await this.prisma.mediaAlbumPhoto.findMany({
      where: { albumId, tenantId, asset: { status: 'ACTIVE', webKey: { not: null } } },
      select: { assetId: true },
    });
    const waiting = await this.prisma.mediaJob.findMany({
      where: { tenantId, type: JOB_REWATERMARK, status: 'QUEUED' },
      select: { assetId: true },
    });
    const skip = new Set(waiting.map((j) => j.assetId));
    const ids = photos.map((p) => p.assetId).filter((id) => !skip.has(id));
    for (let i = 0; i < ids.length; i += ENQUEUE_PARALLEL) {
      const slice = ids.slice(i, i + ENQUEUE_PARALLEL);
      await Promise.all(slice.map((assetId) => this.jobs.enqueue({ tenantId, type: JOB_REWATERMARK, assetId })));
    }
    return { queued: ids.length };
  }

  /**
   * Grava o estado novo das fotos com o álbum trancado: se ele mudou de situação ou se uma foto
   * sumiu desde a leitura, nada é gravado.
   */
  private async curate(
    ctx: BatchContext,
    changed: PhotoWithAsset[],
    data: Prisma.MediaAlbumPhotoUpdateManyMutationInput,
    also?: (tx: Prisma.TransactionClient, status: MediaAlbumStatus) => Promise<void>,
  ): Promise<number> {
    if (changed.length === 0) return 0;
    const { album, actor, dto } = ctx;
    await this.prisma.$transaction(async (tx) => {
      const { status } = await lockAlbum(tx, album.tenantId, album.id);
      this.assertAllowed(ctx, status);
      const { count } = await tx.mediaAlbumPhoto.updateMany({
        where: { id: { in: ids(changed) }, albumId: album.id, tenantId: album.tenantId },
        data: { ...data, curatedById: actor.id, curatedByName: actor.name, curatedAt: new Date() },
      });
      if (count !== changed.length) throw new NotFoundException(STALE_SELECTION);
      await also?.(tx, status);
      const reason = dto.action === 'EXCLUDE' ? { reason: dto.reason } : {};
      await this.record(ctx, 'CURATE', { action: dto.action, ...reason, count }, tx);
    }, ALBUM_TX);
    return changed.length;
  }

  private record(
    { album, actor }: BatchContext,
    action: 'CURATE' | 'DELETE_PHOTOS',
    meta: { action?: AlbumPhotoAction; reason?: string; count: number },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    return this.audit.record(
      { tenantId: album.tenantId, actor, module: 'media', entityType: 'MediaAlbum', entityId: album.id, action, meta },
      tx,
    );
  }
}
