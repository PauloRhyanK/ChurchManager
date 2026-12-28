import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { AlbumLifecycleService } from '../album-lifecycle.service';
import { lockAlbum } from '../album-lock';
import { ALBUM_TX, JOB_CLOSE_ALBUM } from '../photos.constants';
import { MediaPhotoNoticesService } from './media-photo-notices.service';
import { MediaPhotoPackagesService } from './media-photo-packages.service';

const DAY_MS = 86_400_000;
/** O maior `lastDaysNotice` aceito nas configurações. */
const LAST_DAYS_MAX = 30;
/** Padrão da coluna, para a igreja que nunca abriu as configurações. */
const LAST_DAYS_DEFAULT = 7;

/** Rotinas do fim da oferta. O que acontece ao encerrar está em `AlbumLifecycleService.close`. */
@Injectable()
export class MediaAlbumClosingService {
  private readonly logger = new Logger(MediaAlbumClosingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: AlbumLifecycleService,
    private readonly packages: MediaPhotoPackagesService,
    private readonly notices: MediaPhotoNoticesService,
    private readonly jobs: MediaJobsService,
  ) {}

  /** Prazo vencido: o mesmo encerramento do botão. `tenantId` limita a uma igreja. */
  async autoClose(now = new Date(), tenantId?: string): Promise<{ closed: number }> {
    const due = await this.prisma.mediaAlbum.findMany({
      where: { tenantId, status: { in: ['READY', 'PUBLISHED'] }, closesAt: { lte: now } },
      select: { id: true, tenantId: true },
    });
    let closed = 0;
    for (const album of due) {
      try {
        await this.lifecycle.close(album.tenantId, album.id, null, now);
        closed += 1;
      } catch (err) {
        // Encerrado à mão ou reaberto neste instante.
        if (!(err instanceof ConflictException)) this.logger.error(`Álbum ${album.id} não encerrou sozinho: ${(err as Error).message}`);
      }
    }
    return { closed };
  }

  /** Um aviso por pacote oferecido e um por álbum para a coordenação, que também sabe do que ficou sem publicar. */
  async lastDays(now = new Date(), tenantId?: string): Promise<{ albums: number }> {
    const near = await this.prisma.mediaAlbum.findMany({
      where: { tenantId, status: { in: ['READY', 'PUBLISHED'] }, closesAt: { gt: now, lte: new Date(now.getTime() + LAST_DAYS_MAX * DAY_MS) } },
      select: { id: true, tenantId: true, closesAt: true },
    });
    const days = new Map<string, number>();
    let albums = 0;
    for (const album of near) {
      try {
        if (!days.has(album.tenantId)) days.set(album.tenantId, await this.noticeDays(album.tenantId));
        if (album.closesAt!.getTime() > now.getTime() + days.get(album.tenantId)! * DAY_MS) continue;
        await this.warnLastDays(album.tenantId, album.id, now);
        albums += 1;
      } catch (err) {
        this.logger.error(`Últimos dias do álbum ${album.id}: ${(err as Error).message}`);
      }
    }
    return { albums };
  }

  /**
   * Prazo do download vencido: o pacote perde os itens e o arquivo único. As fotos que não são
   * destaque nem estão em outro pacote voltam a ser do encerramento, que as apaga.
   */
  async purgeExpiredDownloads(now = new Date(), tenantId?: string): Promise<{ packages: number }> {
    const rows = await this.prisma.mediaPhotoPackage.findMany({
      where: { tenantId, status: 'RELEASED', downloadUntil: { lte: now }, OR: [{ items: { some: {} } }, { zipKey: { not: null } }] },
      select: { id: true, tenantId: true, albumId: true },
    });
    let packages = 0;
    for (const pkg of rows) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const album = await lockAlbum(tx, pkg.tenantId, pkg.albumId);
          await tx.mediaPhotoPackageItem.deleteMany({ where: { packageId: pkg.id } });
          await this.packages.discardZip(tx, [pkg.id]);
          if (album.status === 'CLOSED') {
            await this.jobs.enqueue({ tenantId: pkg.tenantId, type: JOB_CLOSE_ALBUM, payload: { albumId: album.id } }, tx);
          }
        }, ALBUM_TX);
        packages += 1;
      } catch (err) {
        this.logger.error(`Pacote ${pkg.id} com o prazo vencido não foi limpo: ${(err as Error).message}`);
      }
    }
    return { packages };
  }

  private async noticeDays(tenantId: string): Promise<number> {
    const row = await this.prisma.mediaPhotoSettings.findUnique({ where: { tenantId }, select: { lastDaysNotice: true } });
    return row?.lastDaysNotice ?? LAST_DAYS_DEFAULT;
  }

  private async warnLastDays(tenantId: string, albumId: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      const published = album.status === 'PUBLISHED';
      if (!published && album.status !== 'READY') return;
      const offered = published ? await tx.mediaPhotoPackage.findMany({ where: { tenantId, albumId, status: 'OFFERED' }, select: { id: true, lastDaysNoticeAt: true } }) : [];
      const fresh = offered.filter((p) => !p.lastDaysNoticeAt).map((p) => p.id);
      if (fresh.length > 0) {
        await tx.mediaPhotoPackage.updateMany({ where: { id: { in: fresh } }, data: { lastDaysNoticeAt: now } });
        await this.notices.enqueueSpaced(tenantId, fresh.map((packageId) => ({ kind: 'LAST_DAYS', packageId })), tx);
      }
      if (album.closeNoticeAt) return;
      await tx.mediaAlbum.update({ where: { id: albumId }, data: { closeNoticeAt: now } });
      await this.notices.enqueue(tenantId, { kind: 'LAST_DAYS_TEAM', albumId, offered: published ? offered.length : null }, tx);
    }, ALBUM_TX);
  }
}
