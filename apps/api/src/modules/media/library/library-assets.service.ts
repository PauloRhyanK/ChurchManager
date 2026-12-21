import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MediaAssetKind, MediaAssetUsage } from '@prisma/client';
import { pageArgs, toPaged, type Paged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { mediaAccess } from '../access/media-access';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto, type MediaAssetRow } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import { LIBRARY_STATUSES, type FacetsQueryDto, type LibraryStatus, type ListAssetsQueryDto } from './dto/library.dto';
import { buildAssetOrderBy, buildAssetWhere, buildFacetBase } from './library-query';
import { MediaCollectionsService } from './media-collections.service';

export type AssetFacets = {
  kind: Record<MediaAssetKind, number>;
  usage: Record<MediaAssetUsage, number>;
  status: Record<LibraryStatus, number>;
  archived: number;
};

const zeros = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

@Injectable()
export class LibraryAssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: MediaAssetsService,
    private readonly collections: MediaCollectionsService,
    private readonly storage: PrivateStorageService,
  ) {}

  async list(user: AuthUser, q: ListAssetsQueryDto): Promise<Paged<MediaAssetDto>> {
    const where = buildAssetWhere(user.tenantId, q, await this.scope(user.tenantId, q.collectionId, q.includeChildren));
    const [rows, total] = await Promise.all([
      this.prisma.mediaAsset.findMany({
        where,
        orderBy: buildAssetOrderBy(q),
        include: MEDIA_ASSET_INCLUDE,
        ...pageArgs(q),
      }),
      this.prisma.mediaAsset.count({ where }),
    ]);
    return toPaged(await this.assets.toDtoMany(rows, user), total, q);
  }

  /** Contagens sobre a mesma base da lista (igreja, acervo, busca, coleção); sem storage. */
  async facets(user: AuthUser, q: FacetsQueryDto): Promise<AssetFacets> {
    const base = buildFacetBase(user.tenantId, q.q, await this.scope(user.tenantId, q.collectionId, q.includeChildren));
    const live = { ...base, archivedAt: null };
    const [kinds, usages, statuses, archived] = await Promise.all([
      this.prisma.mediaAsset.groupBy({ by: ['kind'], where: { ...live, status: 'ACTIVE' }, _count: { _all: true } }),
      this.prisma.mediaAsset.groupBy({ by: ['usage'], where: { ...live, status: 'ACTIVE' }, _count: { _all: true } }),
      this.prisma.mediaAsset.groupBy({
        by: ['status'],
        where: { ...live, status: { in: [...LIBRARY_STATUSES] } },
        _count: { _all: true },
      }),
      this.prisma.mediaAsset.count({ where: { ...base, archivedAt: { not: null }, status: { in: [...LIBRARY_STATUSES] } } }),
    ]);
    const out: AssetFacets = {
      kind: zeros(Object.values(MediaAssetKind)),
      usage: zeros(Object.values(MediaAssetUsage)),
      status: zeros(LIBRARY_STATUSES),
      archived,
    };
    for (const r of kinds) out.kind[r.kind] = r._count._all;
    for (const r of usages) out.usage[r.usage] = r._count._all;
    for (const r of statuses) out.status[r.status as LibraryStatus] = r._count._all;
    return out;
  }

  /** Arquivo do acervo da igreja (qualquer situação/arquivamento), com o `include` que `toDto` exige. */
  async findInLibraryOrThrow(tenantId: string, id: string): Promise<MediaAssetRow> {
    const row = await this.prisma.mediaAsset.findFirst({
      where: { id, tenantId, inLibrary: true },
      include: MEDIA_ASSET_INCLUDE,
    });
    if (!row) throw new NotFoundException('Arquivo não encontrado.');
    return row;
  }

  /** Link de download de 5 minutos: o original, ou a versão web (JPEG) com o nome trocado para `.jpg`. */
  async download(user: AuthUser, id: string, variant: 'original' | 'web') {
    const asset = await this.openable(user, id);
    let url: string;
    let fileName = asset.originalName;
    if (variant === 'web') {
      if (!asset.webKey) throw new NotFoundException('Este arquivo não tem versão web.');
      fileName = `${fileName.replace(/\.[^./\\]*$/, '')}.jpg`;
      url = await this.storage.getDownloadUrl(asset.webKey, fileName, 'image/jpeg');
    } else {
      url = await this.storage.getDownloadUrl(asset.storageKey, fileName, asset.contentType);
    }
    return { url, fileName, expiresAt: new Date(Date.now() + 300_000).toISOString() };
  }

  /** Link de 1 hora para tocar o original de vídeo ou áudio. */
  async play(user: AuthUser, id: string) {
    const asset = await this.openable(user, id);
    if (asset.kind !== 'VIDEO' && asset.kind !== 'AUDIO') {
      throw new BadRequestException('Só vídeo e áudio podem ser tocados.');
    }
    const url = await this.storage.getSignedUrl(asset.storageKey, 3600, asset.contentType);
    return { url, expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  }

  /** Acha no acervo e confere uso restrito e processamento, antes de assinar qualquer coisa. */
  private async openable(user: AuthUser, id: string): Promise<MediaAssetRow> {
    const asset = await this.findInLibraryOrThrow(user.tenantId, id);
    if (asset.usage === 'RESTRICTED' && !mediaAccess(user).isAdmin) {
      throw new ForbiddenException('Arquivo restrito à coordenação.');
    }
    if (asset.status === 'UPLOADING' || asset.status === 'PROCESSING') {
      throw new ConflictException('O arquivo ainda está sendo processado.');
    }
    return asset;
  }

  /** `undefined` = qualquer coleção; `null` = sem coleção; id alheio ou inexistente → 404 do `scopeIds`. */
  private scope(tenantId: string, collectionId: string | undefined, includeChildren: boolean) {
    if (!collectionId) return Promise.resolve(undefined);
    if (collectionId === 'none') return Promise.resolve(null);
    return this.collections.scopeIds(tenantId, collectionId, includeChildren);
  }
}
