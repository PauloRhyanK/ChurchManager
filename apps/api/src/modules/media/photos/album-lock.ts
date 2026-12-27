import { NotFoundException } from '@nestjs/common';
import type { MediaAlbum, Prisma } from '@prisma/client';

export const ALBUM_NOT_FOUND = 'Álbum não encontrado.';

/** Só a tranca da linha do álbum, até o fim da transação. */
export async function lockAlbumRow(tx: Prisma.TransactionClient, albumId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM media_albums WHERE id = ${albumId}::uuid FOR UPDATE`;
}

/**
 * Tranca o álbum até o fim da transação e o lê de novo. Curadoria, envio e encerramento passam por
 * aqui: quem chega depois enxerga a situação que o outro deixou.
 */
export async function lockAlbum(tx: Prisma.TransactionClient, tenantId: string, albumId: string): Promise<MediaAlbum> {
  await lockAlbumRow(tx, albumId);
  const album = await tx.mediaAlbum.findFirst({ where: { id: albumId, tenantId } });
  if (!album) throw new NotFoundException(ALBUM_NOT_FOUND);
  return album;
}
