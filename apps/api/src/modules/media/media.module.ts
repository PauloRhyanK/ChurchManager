import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { MediaAssetsController } from './assets/media-assets.controller';
import { MediaAssetsService } from './assets/media-assets.service';
import { LibraryActionsService } from './library/library-actions.service';
import { LibraryAssetsController } from './library/library-assets.controller';
import { LibraryAssetsService } from './library/library-assets.service';
import { LibraryDeleteService } from './library/library-delete.service';
import { MediaCollectionsController } from './library/media-collections.controller';
import { MediaCollectionsService } from './library/media-collections.service';
import { MediaTagsController } from './library/media-tags.controller';
import { MediaTagsService } from './library/media-tags.service';
import { ProcessAssetHandler } from './processing/process-asset.handler';
import { MediaUploadService } from './upload/media-upload.service';
import { MediaUploadsController } from './upload/media-uploads.controller';
import { MediaCleanupRoutine } from './worker/media-cleanup.routine';
import { MediaJobRegistry } from './worker/media-job.registry';
import { MediaJobsController } from './worker/media-jobs.controller';
import { MediaJobsService } from './worker/media-jobs.service';
import { MediaRoutineRegistry } from './worker/media-routine.registry';
import { MediaWatermarkRegistry } from './worker/media-watermark.registry';
import { MediaWorkerService } from './worker/media-worker.service';

/**
 * Mídia e Marketing: ponto de registro de toda a área. Cada etapa acrescenta os seus
 * controllers e providers aqui e registra jobs e rotinas pelos registros do worker.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [
    // cada etapa acrescenta as suas linhas no fim deste bloco
    MediaUploadsController,
    MediaJobsController,
    MediaCollectionsController,
    MediaTagsController,
    LibraryAssetsController,

    // Por último e sozinho: MediaAssetsController (dono de `assets/:id`). Antes dele,
    // uma rota fixa como `assets/facets` cairia no `:id` (o Express casa na ordem de registro).
    MediaAssetsController,
  ],
  providers: [
    MediaJobRegistry,
    MediaRoutineRegistry,
    MediaWatermarkRegistry,
    MediaJobsService,
    MediaWorkerService,
    MediaCleanupRoutine,
    MediaUploadService,
    ProcessAssetHandler,
    MediaAssetsService,
    MediaCollectionsService,
    MediaTagsService,
    LibraryAssetsService,
    // cada etapa acrescenta as suas linhas no fim deste bloco
    LibraryActionsService,
    LibraryDeleteService,
  ],
  exports: [
    MediaJobRegistry,
    MediaRoutineRegistry,
    MediaWatermarkRegistry,
    MediaJobsService,
    MediaUploadService,
    MediaAssetsService,
    MediaCollectionsService,
    LibraryAssetsService,
  ],
})
export class MediaModule {}
