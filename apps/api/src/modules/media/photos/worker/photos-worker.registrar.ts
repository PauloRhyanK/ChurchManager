import { Injectable, OnModuleInit } from '@nestjs/common';
import { MediaJobRegistry } from '../../worker/media-job.registry';
import { MediaRoutineRegistry } from '../../worker/media-routine.registry';
import { MediaWatermarkRegistry } from '../../worker/media-watermark.registry';
import { PhotoSettingsService } from '../photo-settings.service';
import { ALBUM_ROUTINE_MINUTES, JOB_CLOSE_ALBUM, JOB_REWATERMARK } from '../photos.constants';
import { AlbumRoutine } from './album-routine';
import { CloseAlbumProcessor } from './close-album.processor';
import { RewatermarkProcessor } from './rewatermark.processor';

/** Liga os jobs, a rotina e a marca d'água das fotos do culto aos registros do worker da mídia. */
@Injectable()
export class PhotosWorkerRegistrar implements OnModuleInit {
  constructor(
    private readonly registry: MediaJobRegistry,
    private readonly routines: MediaRoutineRegistry,
    private readonly watermarks: MediaWatermarkRegistry,
    private readonly settings: PhotoSettingsService,
    private readonly rewatermark: RewatermarkProcessor,
    private readonly closeAlbum: CloseAlbumProcessor,
    private readonly routine: AlbumRoutine,
  ) {}

  onModuleInit(): void {
    this.watermarks.setProvider((tenantId) => this.settings.watermarkOptions(tenantId));
    this.registry.register(JOB_REWATERMARK, (job) => this.rewatermark.handle(job));
    this.registry.register(JOB_CLOSE_ALBUM, (job) => this.closeAlbum.handle(job));
    this.routines.register('photos.albums', ALBUM_ROUTINE_MINUTES, () => this.routine.run());
  }
}
