import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { lockAlbumRow } from './album-lock';
import type { PhotoWithAsset } from './album.types';
import { MediaPhotoPackagesService } from './offer/media-photo-packages.service';
import { ALBUM_TX } from './photos.constants';

/** Fotos apagadas ao mesmo tempo (até quatro objetos cada). */
const PARALLEL = 4;
const INTERRUPTED = 'A exclusão foi interrompida. Remova de novo.';

/**
 * Apaga fotos do álbum: primeiro os objetos do bucket, depois o registro. Se o storage falha, o
 * registro daquela foto fica (com o arquivo em `FAILED`) e o erro sobe: nada sobra no bucket sem dono.
 * Destaque nunca é apagado, mesmo que tenha virado destaque depois da conferência de quem chamou.
 */
@Injectable()
export class AlbumPhotoEraser {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly packages: MediaPhotoPackagesService,
  ) {}

  /**
   * Devolve quantas apagou; `onErased` diz quais, inclusive quando a chamada termina em erro. `still`:
   * condição que a foto ainda precisa cumprir, conferida com o álbum trancado.
   */
  async erase(photos: PhotoWithAsset[], onErased?: (photo: PhotoWithAsset) => void, still?: Prisma.MediaAlbumPhotoWhereInput): Promise<number> {
    let erased = 0;
    for (let i = 0; i < photos.length; i += PARALLEL) {
      const claimed = await this.claim(photos.slice(i, i + PARALLEL), still);
      const results = await Promise.allSettled(
        claimed.map(async ({ photo, keys }) => {
          await this.deleteObjects(keys);
          await this.prisma.mediaAsset.deleteMany({ where: { id: photo.assetId, tenantId: photo.tenantId } });
          erased += 1;
          onErased?.(photo);
        }),
      );
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    }
    return erased;
  }

  /**
   * Tira o arquivo de `ACTIVE` ou `PROCESSING` antes de tocar no bucket: daí em diante destacar,
   * refazer a marca d'água e terminar o processamento não valem mais para ele. O álbum fica trancado
   * enquanto isso, como no destaque. As chaves são lidas depois da reivindicação.
   */
  private async claim(photos: PhotoWithAsset[], still?: Prisma.MediaAlbumPhotoWhereInput): Promise<{ photo: PhotoWithAsset; keys: string[] }[]> {
    const ids = photos.map((p) => p.assetId);
    const rows = await this.prisma.$transaction(async (tx) => {
      for (const albumId of [...new Set(photos.map((p) => p.albumId))].sort()) await lockAlbumRow(tx, albumId);
      const where: Prisma.MediaAssetWhereInput = { id: { in: ids }, albumPhoto: { ...still, highlight: false } };
      await tx.mediaAsset.updateMany({ where, data: { status: 'FAILED', processingError: INTERRUPTED } });
      const claimed = await tx.mediaAsset.findMany({
        where,
        select: { id: true, storageKey: true, webKey: true, thumbKey: true, watermarkKey: true },
      });
      // Aqui, e não antes: um arquivo único com a foto pode ter sido montado depois da conferência de quem chamou.
      const gone = new Set(claimed.map((r) => r.id));
      const dropped = photos.filter((p) => gone.has(p.assetId));
      if (dropped.length > 0) await this.packages.discardZipForPhotos(tx, dropped[0].tenantId, dropped.map((p) => p.id));
      return claimed;
    }, ALBUM_TX);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return photos.flatMap((photo) => {
      const row = byId.get(photo.assetId);
      if (!row) return [];
      const keys = [row.storageKey, row.webKey, row.thumbKey, row.watermarkKey].filter((k): k is string => !!k);
      return [{ photo, keys }];
    });
  }

  /** Tenta todos antes de falhar, para a rodada seguinte ter menos a fazer. */
  private async deleteObjects(keys: string[]): Promise<void> {
    const results = await Promise.allSettled(keys.map((key) => this.storage.deletePrivateObject(key)));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
}
