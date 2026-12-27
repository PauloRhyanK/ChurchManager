import { Injectable } from '@nestjs/common';
import type { MediaAlbum } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MediaCollectionsService } from '../library/media-collections.service';
import { albumCollectionName, COLLECTION_NAME_MAX } from './album-rules';
import { ROOT_COLLECTION_NAME } from './photos.constants';

/** Coleção do álbum no acervo: "Fotos do culto" › ano › "14/12 · Culto de domingo · 19h". */
@Injectable()
export class AlbumCollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collections: MediaCollectionsService,
  ) {}

  /** Cria no primeiro destaque. Repetir a chamada devolve a mesma (`refId` = id do álbum). */
  async ensure(album: MediaAlbum): Promise<string> {
    if (album.collectionId) return album.collectionId;
    const { tenantId } = album;
    const root = await this.collections.ensureSystemCollection(tenantId, { type: 'ALBUM', name: ROOT_COLLECTION_NAME });
    const year = await this.collections.ensureSystemCollection(tenantId, {
      type: 'ALBUM',
      name: String(album.date.getUTCFullYear()),
      parentId: root.id,
    });
    const own = await this.collections.ensureSystemCollection(tenantId, {
      type: 'ALBUM',
      name: await this.freeName(album, year.id),
      parentId: year.id,
      refId: album.id,
    });
    await this.prisma.mediaAlbum.updateMany({
      where: { id: album.id, tenantId, collectionId: null },
      data: { collectionId: own.id },
    });
    return own.id;
  }

  /** Irmã com o mesmo nome (dois álbuns do mesmo evento no mesmo dia): " (2)", " (3)"… */
  private async freeName(album: MediaAlbum, parentId: string): Promise<string> {
    const siblings = await this.prisma.mediaCollection.findMany({
      where: { tenantId: album.tenantId, parentId },
      select: { name: true, refId: true },
    });
    const taken = new Set(siblings.filter((s) => s.refId !== album.id).map((s) => s.name.toLowerCase()));
    const base = albumCollectionName(album);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
      const suffix = ` (${n})`;
      name = base.slice(0, COLLECTION_NAME_MAX - suffix.length) + suffix;
    }
    return name;
  }
}
