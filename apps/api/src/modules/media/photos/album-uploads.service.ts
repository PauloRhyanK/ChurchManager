import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaAlbum, MediaAsset, MediaAssetStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { MediaUploadService } from '../upload/media-upload.service';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadPart, MediaUploadParts } from '../upload/media-upload.types';
import { lockAlbum } from './album-lock';
import { notAllowedIn } from './album-rules';
import { albumAssetsWhere, AlbumsService, liveUploadsWhere } from './albums.service';
import type { AlbumUploadDto } from './dto/photos.dto';
import { ALBUM_MAX_PHOTOS, ALBUM_TX, ALBUM_UPLOAD_EXTENSIONS, ALBUM_UPLOAD_MAX_BYTES } from './photos.constants';

const duplicate = () => new ConflictException({ code: 'DUPLICATE', message: 'Já estava no álbum.' });

/**
 * Envio de fotos para o álbum, sobre o `MediaUploadService`. O que liga um envio em andamento ao
 * álbum é `uploadBatchId`; a `MediaAlbumPhoto` nasce quando o envio do arquivo é concluído.
 */
@Injectable()
export class AlbumUploadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: MediaUploadService,
    private readonly albums: AlbumsService,
  ) {}

  async begin(user: AuthUser, albumId: string, file: AlbumUploadDto): Promise<MediaUploadBegin> {
    const album = await this.openAlbum(user.tenantId, albumId);
    const [photos, uploading] = await Promise.all([
      this.prisma.mediaAlbumPhoto.count({ where: { albumId } }),
      this.prisma.mediaAsset.count({ where: { ...albumAssetsWhere(user.tenantId, albumId), ...liveUploadsWhere() } }),
    ]);
    if (await this.isDuplicate(album, file.fileName, BigInt(file.sizeBytes))) throw duplicate();
    if (photos + uploading >= ALBUM_MAX_PHOTOS) {
      throw new ConflictException(`O álbum chegou ao limite de ${ALBUM_MAX_PHOTOS.toLocaleString('pt-BR')} fotos.`);
    }
    const author = await this.uploads.uploader(user);
    return this.uploads.begin(
      { ...this.context(user.tenantId, albumId), uploadedBy: author, creditName: author.name },
      {
        fileName: file.fileName,
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        kind: 'PHOTO',
        width: file.width ?? null,
        height: file.height ?? null,
      },
    );
  }

  async parts(user: AuthUser, albumId: string, assetId: string, numbers: number[]): Promise<MediaUploadParts> {
    await this.ownedAsset(user.tenantId, albumId, assetId);
    return this.uploads.parts(this.context(user.tenantId, albumId), assetId, numbers);
  }

  async complete(
    user: AuthUser,
    albumId: string,
    assetId: string,
    parts?: MediaUploadPart[],
  ): Promise<{ assetId: string; status: MediaAssetStatus }> {
    const { tenantId } = user;
    const album = await this.openAlbum(tenantId, albumId);
    const sent = await this.ownedAsset(tenantId, albumId, assetId);
    const ctx = this.context(tenantId, albumId);
    // Duas abas mandando a mesma pasta: quem chega depois é descartado.
    if (sent.status === 'UPLOADING' && (await this.isDuplicate(album, sent.originalName, sent.sizeBytes, assetId))) {
      await this.uploads.cancel(ctx, assetId);
      throw duplicate();
    }
    const asset = await this.uploads.complete(ctx, assetId, parts);
    const current = await this.prisma.$transaction(async (tx) => {
      const locked = await lockAlbum(tx, tenantId, albumId);
      // A foto nasce mesmo que o álbum tenha mudado enquanto o storage conferia: sem ela, o
      // encerramento não acharia o arquivo e ele ficaria no bucket.
      await tx.mediaAlbumPhoto.createMany({ data: [{ tenantId, albumId, assetId }], skipDuplicates: true });
      await tx.mediaAsset.updateMany({
        where: { id: assetId, tenantId },
        data: { worshipServiceId: locked.worshipServiceId, eventId: locked.eventId },
      });
      return locked;
    }, ALBUM_TX);
    if (current.status !== 'OPEN') throw notAllowedIn(current.status);
    return { assetId: asset.id, status: asset.status };
  }

  /** Vale com o álbum em qualquer situação: tirar um envio que não vai chegar nunca atrapalha. */
  async cancel(user: AuthUser, albumId: string, assetId: string): Promise<void> {
    await this.ownedAsset(user.tenantId, albumId, assetId);
    await this.uploads.cancel(this.context(user.tenantId, albumId), assetId);
  }

  private context(tenantId: string, albumId: string): MediaUploadContext {
    return {
      tenantId,
      source: 'ALBUM',
      inLibrary: false,
      uploadedBy: null,
      uploadBatchId: albumId,
      limits: { accept: ALBUM_UPLOAD_EXTENSIONS, maxBytes: { IMAGE: ALBUM_UPLOAD_MAX_BYTES } },
      watermark: true,
    };
  }

  private async openAlbum(tenantId: string, albumId: string): Promise<MediaAlbum> {
    const album = await this.albums.loadOrThrow(tenantId, albumId);
    if (album.status !== 'OPEN') throw notAllowedIn(album.status);
    return album;
  }

  private async ownedAsset(tenantId: string, albumId: string, assetId: string): Promise<MediaAsset> {
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id: assetId, ...albumAssetsWhere(tenantId, albumId) } });
    if (!asset) throw new NotFoundException('Arquivo não encontrado.');
    return asset;
  }

  private async isDuplicate(album: MediaAlbum, fileName: string, sizeBytes: bigint, ownId?: string): Promise<boolean> {
    const found = await this.prisma.mediaAlbumPhoto.findFirst({
      where: {
        albumId: album.id,
        tenantId: album.tenantId,
        ...(ownId ? { assetId: { not: ownId } } : {}),
        asset: { originalName: fileName.slice(0, 255), sizeBytes },
      },
      select: { id: true },
    });
    return !!found;
  }
}
