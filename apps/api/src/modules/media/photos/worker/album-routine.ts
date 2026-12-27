import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { AlbumNoticesService } from '../album-notices.service';
import { closeDeletablePhotosWhere } from '../album-rules';
import { ALBUM_ROUTINE_MINUTES, JOB_CLOSE_ALBUM } from '../photos.constants';

/** Folga para o envio que está sendo concluído agora e para o job que acabou de sair da fila. */
const GRACE_MS = ALBUM_ROUTINE_MINUTES * 60_000;
const ORPHANS_PER_RUN = 500;

/** Rotina `photos.albums`: aviso de prazo vencido, foto sem álbum e encerramento parado. Não apaga nada. */
@Injectable()
export class AlbumRoutine {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notices: AlbumNoticesService,
    private readonly jobs: MediaJobsService,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    await this.noticeOverdue(now);
    await this.adoptOrphans(now);
    await this.resumeClosing(now);
  }

  /** Um aviso por álbum: a marca vem antes do e-mail, que não volta atrás se falhar. */
  private async noticeOverdue(now: Date): Promise<void> {
    const albums = await this.prisma.mediaAlbum.findMany({
      where: { status: 'READY', closesAt: { lte: now }, closeNoticeAt: null },
    });
    for (const album of albums) {
      const { count } = await this.prisma.mediaAlbum.updateMany({
        where: { id: album.id, status: 'READY', closeNoticeAt: null },
        data: { closeNoticeAt: now },
      });
      if (count === 1) await this.notices.overdue(album);
    }
  }

  /**
   * A API caiu entre conferir o envio e criar a `MediaAlbumPhoto`: o arquivo volta para o álbum.
   * Sem isto, ninguém o veria e o encerramento não o apagaria do bucket.
   */
  private async adoptOrphans(now: Date): Promise<void> {
    const orphans = await this.prisma.mediaAsset.findMany({
      where: {
        source: 'ALBUM',
        status: { not: 'UPLOADING' },
        uploadBatchId: { not: null },
        albumPhoto: null,
        createdAt: { lt: new Date(now.getTime() - GRACE_MS) },
      },
      orderBy: { createdAt: 'desc' },
      take: ORPHANS_PER_RUN,
      select: { id: true, tenantId: true, uploadBatchId: true },
    });
    if (orphans.length === 0) return;
    const albums = await this.prisma.mediaAlbum.findMany({
      where: { id: { in: orphans.map((o) => o.uploadBatchId!) } },
      select: { id: true, tenantId: true },
    });
    const tenantOf = new Map(albums.map((a) => [a.id, a.tenantId]));
    const data = orphans
      .filter((o) => tenantOf.get(o.uploadBatchId!) === o.tenantId)
      .map((o) => ({ tenantId: o.tenantId, albumId: o.uploadBatchId!, assetId: o.id }));
    if (data.length > 0) await this.prisma.mediaAlbumPhoto.createMany({ data, skipDuplicates: true });
  }

  /** O job de encerramento falhou até desistir: volta à fila, se não há outro vivo para o álbum. */
  private async resumeClosing(now: Date): Promise<void> {
    const closed = await this.prisma.mediaAlbum.findMany({
      where: { status: 'CLOSED', closedAt: { lt: new Date(now.getTime() - GRACE_MS) } },
      select: { id: true, tenantId: true },
    });
    if (closed.length === 0) return;
    const albumId = { in: closed.map((a) => a.id) };
    const left = await Promise.all([
      this.prisma.mediaAlbumPhoto.groupBy({
        by: ['albumId'],
        where: { OR: closed.map((a) => closeDeletablePhotosWhere(a.id)) },
        _count: { _all: true },
      }),
      // Rostos e ligações saem antes das fotos: álbum só com destaques também pode ter parado aí.
      this.prisma.mediaPersonMatch.groupBy({ by: ['albumId'], where: { albumId }, _count: { _all: true } }),
      this.prisma.mediaFace.groupBy({ by: ['albumId'], where: { albumId }, _count: { _all: true } }),
      // Vencida, a coleção é da rotina do prazo.
      this.prisma.mediaAlbumRecognition.findMany({
        where: { albumId, collectionId: { not: null }, indexExpiresAt: { gt: now } },
        select: { albumId: true },
      }),
    ]);
    const stuck = new Set(left.flat().map((row) => row.albumId));
    for (const { id, tenantId } of closed.filter((a) => stuck.has(a.id))) {
      const live = await this.prisma.mediaJob.count({
        where: {
          tenantId,
          type: JOB_CLOSE_ALBUM,
          status: { in: ['QUEUED', 'RUNNING'] },
          payload: { path: ['albumId'], equals: id },
        },
      });
      if (live === 0) await this.jobs.enqueue({ tenantId, type: JOB_CLOSE_ALBUM, payload: { albumId: id } });
    }
  }
}
