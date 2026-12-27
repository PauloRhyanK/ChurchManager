import { ConflictException, Injectable } from '@nestjs/common';
import type { MediaAlbum, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService, type AuditActor } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { addDays } from '../../ledger/core/ledger-dates';
import { MediaJobsService } from '../worker/media-jobs.service';
import { lockAlbum } from './album-lock';
import { AlbumNoticesService } from './album-notices.service';
import { assertAlbumTransition, closeDeletablePhotosWhere, notAllowedIn } from './album-rules';
import type { AlbumAction, AlbumCloseStats, MediaAlbumDto } from './album.types';
import { albumAssetsWhere, AlbumsService, liveUploadsWhere } from './albums.service';
import { AlbumRecognitionService } from './faces/album-recognition.service';
import { MediaPhotoPackagesService } from './offer/media-photo-packages.service';
import { ALBUM_TX, JOB_CLOSE_ALBUM } from './photos.constants';
import { PhotoSettingsService } from './photo-settings.service';

type AlbumData = Prisma.MediaAlbumUncheckedUpdateInput;

/** As transições da situação do álbum. Cada uma grava com o álbum trancado e fica na auditoria. */
@Injectable()
export class AlbumLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly albums: AlbumsService,
    private readonly settings: PhotoSettingsService,
    private readonly notices: AlbumNoticesService,
    private readonly jobs: MediaJobsService,
    private readonly audit: AuditService,
    private readonly recognition: AlbumRecognitionService,
    private readonly packages: MediaPhotoPackagesService,
  ) {}

  async closeUploads(user: AuthUser, albumId: string): Promise<MediaAlbumDto> {
    return this.respond(user, await this.move(user, albumId, 'CLOSE_UPLOADS', { uploadsClosedAt: new Date() }));
  }

  async reopenUploads(user: AuthUser, albumId: string): Promise<MediaAlbumDto> {
    return this.respond(user, await this.move(user, albumId, 'REOPEN_UPLOADS', { uploadsClosedAt: null }));
  }

  /** Marca o prazo de guarda, começa o reconhecimento e avisa por e-mail. Falha nesses dois não desfaz a conclusão. */
  async finishCuration(user: AuthUser, albumId: string): Promise<MediaAlbumDto> {
    const { offerDays } = await this.settings.get(user.tenantId);
    const readyAt = new Date();
    const data = { readyAt, closesAt: addDays(readyAt, offerDays), closeNoticeAt: null };
    const album = await this.move(user, albumId, 'FINISH_CURATION', data, async (tx) => {
      const busy = await tx.mediaAsset.count({
        where: { ...albumAssetsWhere(user.tenantId, albumId), OR: [liveUploadsWhere(), { status: 'PROCESSING' }] },
      });
      if (busy > 0) throw new ConflictException('Ainda há fotos enviando ou processando.');
    });
    await this.recognition.startForAlbum(user.tenantId, albumId, { id: user.userId });
    const counts = (await this.albums.countsFor(album.tenantId, [album])).get(album.id)!;
    await this.notices.curationFinished(album, counts);
    return this.respond(user, album);
  }

  /** O aviso de últimos dias (`closeNoticeAt`) recomeça quando a curadoria é concluída de novo. */
  async reopenCuration(user: AuthUser, albumId: string): Promise<MediaAlbumDto> {
    return this.respond(user, await this.move(user, albumId, 'REOPEN_CURATION', { readyAt: null, closesAt: null }, (tx) =>
      this.recognition.assertNotRunning(user.tenantId, albumId, tx),
    ));
  }

  /**
   * Encerra na hora, expira o que estava só oferecido, guarda os números e deixa na fila o job que
   * apaga o que não é destaque nem foi entregue. Não tem volta. `dueBy`: só se o prazo já venceu
   * nessa hora, quando quem encerra é o sistema.
   */
  async close(tenantId: string, albumId: string, actor: AuditActor | null, dueBy?: Date): Promise<MediaAlbum> {
    return this.prisma.$transaction(async (tx) => {
      const before = await lockAlbum(tx, tenantId, albumId);
      const status = assertAlbumTransition('CLOSE', before.status);
      if (dueBy && (!before.closesAt || before.closesAt > dueBy)) throw notAllowedIn(before.status);
      await this.packages.expireOffered(tx, tenantId, albumId);
      const count = (where: Prisma.MediaAlbumPhotoWhereInput) => tx.mediaAlbumPhoto.count({ where });
      const closeStats: AlbumCloseStats = {
        photos: await count({ albumId }),
        highlights: await count({ albumId, highlight: true }),
        excluded: await count({ albumId, excluded: true }),
        deleted: await count(closeDeletablePhotosWhere(albumId)),
      };
      const album = await tx.mediaAlbum.update({ where: { id: albumId }, data: { status, closedAt: new Date(), closeStats } });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: 'media',
          entityType: 'MediaAlbum',
          entityId: albumId,
          action: 'CLOSE',
          before: { status: before.status },
          after: closeStats,
          ...(actor ? {} : { meta: { auto: true } }),
        },
        tx,
      );
      await this.jobs.enqueue({ tenantId, type: JOB_CLOSE_ALBUM, payload: { albumId } }, tx);
      return album;
    }, ALBUM_TX);
  }

  private async move(
    user: AuthUser,
    albumId: string,
    action: AlbumAction,
    data: AlbumData,
    check?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<MediaAlbum> {
    const { tenantId } = user;
    return this.prisma.$transaction(async (tx) => {
      const before = await lockAlbum(tx, tenantId, albumId);
      const status = assertAlbumTransition(action, before.status);
      await check?.(tx);
      const album = await tx.mediaAlbum.update({ where: { id: albumId }, data: { ...data, status } });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: 'media',
          entityType: 'MediaAlbum',
          entityId: albumId,
          action: 'STATUS',
          meta: { from: before.status, to: status },
        },
        tx,
      );
      return album;
    }, ALBUM_TX);
  }

  private respond(user: AuthUser, album: MediaAlbum): Promise<MediaAlbumDto> {
    return this.albums.toDto(album, user, { photographers: true });
  }
}
