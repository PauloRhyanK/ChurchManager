import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { MediaAssetsController } from './assets/media-assets.controller';
import { MediaAssetsService } from './assets/media-assets.service';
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
    // cada etapa acrescenta as suas linhas no fim deste bloco
  ],
  exports: [
    MediaJobRegistry,
    MediaRoutineRegistry,
    MediaWatermarkRegistry,
    MediaJobsService,
    MediaUploadService,
    MediaAssetsService,
  ],
})
export class MediaModule {}
