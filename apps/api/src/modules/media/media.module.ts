import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { ProcessAssetHandler } from './processing/process-asset.handler';
import { MediaUploadService } from './upload/media-upload.service';
import { MediaUploadsController } from './upload/media-uploads.controller';
import { MediaCleanupRoutine } from './worker/media-cleanup.routine';
import { MediaJobRegistry } from './worker/media-job.registry';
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

    // Por último e sozinho: MediaAssetsController (dono de `assets/:id`, Task 8). Antes dele,
    // uma rota fixa como `assets/facets` cairia no `:id` (o Express casa na ordem de registro).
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
    // cada etapa acrescenta as suas linhas no fim deste bloco
  ],
  exports: [
    MediaJobRegistry,
    MediaRoutineRegistry,
    MediaWatermarkRegistry,
    MediaJobsService,
    MediaUploadService,
  ],
})
export class MediaModule {}
