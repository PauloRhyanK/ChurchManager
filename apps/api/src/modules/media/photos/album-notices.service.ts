import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaAlbum } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { type EmailMessage, Mailer } from '../../mail/mailer';
import { panelUrl } from '../upload-links/panel-url';
import { buildAlbumOverdueEmail, buildCurationFinishedEmail, buildRecognitionDoneEmail } from './album-emails';
import type { AlbumCounts } from './album.types';
import { PhotoSettingsService } from './photo-settings.service';

/**
 * Avisos do álbum para os e-mails das configurações. Chamado depois de a mudança estar gravada;
 * nenhum método rejeita: a falha vai para o log e não impede o aviso aos demais.
 */
@Injectable()
export class AlbumNoticesService {
  private readonly logger = new Logger(AlbumNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PhotoSettingsService,
    private readonly mailer: Mailer,
    private readonly config: ConfigService,
  ) {}

  /** Link do álbum no painel. */
  albumUrl(albumId: string): string {
    return panelUrl(this.config, `/midia/fotos/${albumId}`);
  }

  async curationFinished(album: MediaAlbum, counts: AlbumCounts): Promise<void> {
    await this.deliver(album, 'curadoria concluída', async () => (to) =>
      buildCurationFinishedEmail({
        to,
        albumTitle: album.title,
        albumUrl: this.albumUrl(album.id),
        photos: counts.photos,
        highlights: counts.highlights,
        excluded: counts.excluded,
        closesAt: album.closesAt!,
      }),
    );
  }

  async recognitionDone(album: MediaAlbum, summary: { people: number; pending: number }): Promise<void> {
    await this.deliver(album, 'reconhecimento concluído', async () => (to) =>
      buildRecognitionDoneEmail({ to, albumTitle: album.title, albumUrl: this.albumUrl(album.id), people: summary.people, pending: summary.pending }),
    );
  }

  async overdue(album: MediaAlbum): Promise<void> {
    await this.deliver(album, 'prazo vencido', async () => {
      const photos = await this.prisma.mediaAlbumPhoto.count({ where: { albumId: album.id } });
      return (to) =>
        buildAlbumOverdueEmail({
          to,
          albumTitle: album.title,
          albumUrl: this.albumUrl(album.id),
          closesAt: album.closesAt!,
          photos,
        });
    });
  }

  private async deliver(album: MediaAlbum, what: string, prepare: () => Promise<(to: string) => EmailMessage>): Promise<void> {
    try {
      const { notifyEmails } = await this.settings.get(album.tenantId);
      if (notifyEmails.length === 0) return;
      const build = await prepare();
      const results = await Promise.allSettled(notifyEmails.map(async (to) => this.mailer.send(build(to))));
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) this.warn(album, what, `${failed.length} de ${results.length}`, failed[0].reason);
    } catch (err) {
      this.warn(album, what, 'todos', err);
    }
  }

  /** O endereço de quem não recebeu não vai para o log. */
  private warn(album: MediaAlbum, what: string, howMany: string, err: unknown): void {
    this.logger.warn(`Aviso de ${what} do álbum ${album.id} não saiu (${howMany}): ${(err as Error)?.message}`);
  }
}
