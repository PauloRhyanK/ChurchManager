import { Injectable } from '@nestjs/common';
import type { MediaAlbum, MediaJob } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { AlbumPhotoEraser } from '../album-photo-eraser.service';
import { closeDeletablePhotosWhere } from '../album-rules';
import { PHOTO_INCLUDE } from '../album.types';
import { FacePurgeService } from '../faces/face-purge.service';
import { CLOSE_ALBUM_BLOCK, CLOSE_ALBUM_WAIT_MS, JOB_CLOSE_ALBUM } from '../photos.constants';

/** `again`: há mais a fazer já; `wait`: falta algo que ainda não terminou (nova rodada em 1 minuto). */
export type CloseAlbumStepResult = 'done' | 'again' | 'wait';
export type CloseAlbumStep = { name: string; run(album: MediaAlbum): Promise<CloseAlbumStepResult> };

/**
 * `CLOSE_ALBUM`: apaga, em blocos, o que o encerramento manda apagar. Uma rodada roda os passos na
 * ordem e para no primeiro que não terminou; erro sobe e o worker tenta de novo. Rodar de novo um
 * álbum já limpo não faz nada.
 */
@Injectable()
export class CloseAlbumProcessor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eraser: AlbumPhotoEraser,
    private readonly jobs: MediaJobsService,
    private readonly purge: FacePurgeService,
  ) {}

  /** Na ordem. As etapas seguintes acrescentam os passos delas antes de `delete-photos`. */
  steps(): CloseAlbumStep[] {
    return [
      { name: 'faces', run: (album) => this.purgeFaces(album) },
      { name: 'delete-photos', run: (album) => this.deletePhotosBlock(album) },
    ];
  }

  async handle(job: MediaJob): Promise<void> {
    const { tenantId } = job;
    const albumId = (job.payload as { albumId?: unknown } | null)?.albumId;
    if (typeof albumId !== 'string') return;
    const album = await this.prisma.mediaAlbum.findFirst({ where: { id: albumId, tenantId } });
    if (!album || album.status !== 'CLOSED') return;
    for (const step of this.steps()) {
      const result = await step.run(album);
      if (result === 'done') continue;
      const next = { tenantId, type: JOB_CLOSE_ALBUM, payload: { albumId } };
      await this.jobs.enqueue(
        result === 'wait' ? { ...next, runAfter: new Date(Date.now() + CLOSE_ALBUM_WAIT_MS) } : next,
      );
      return;
    }
  }

  /** Índice, rostos e ligações, inclusive as dos destaques que ficam no acervo. */
  private async purgeFaces(album: MediaAlbum): Promise<CloseAlbumStepResult> {
    await this.purge.purgeAlbum(album.tenantId, album.id, 'CLOSED');
    return 'done';
  }

  /** Foto ainda processando fica para depois: apagada pela metade, o worker regravaria as variantes. */
  async deletePhotosBlock(album: MediaAlbum): Promise<CloseAlbumStepResult> {
    const deletable = closeDeletablePhotosWhere(album.id);
    const photos = await this.prisma.mediaAlbumPhoto.findMany({
      where: { AND: [deletable, { asset: { status: { not: 'PROCESSING' } } }] },
      include: PHOTO_INCLUDE,
      orderBy: { id: 'asc' },
      take: CLOSE_ALBUM_BLOCK,
    });
    const erased = await this.eraser.erase(photos, undefined, deletable);
    if ((await this.prisma.mediaAlbumPhoto.count({ where: deletable })) === 0) return 'done';
    return erased > 0 ? 'again' : 'wait';
  }
}
