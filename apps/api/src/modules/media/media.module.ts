import { Module } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { TenantsModule } from '../tenants/tenants.module';
import { MediaAssetsController } from './assets/media-assets.controller';
import { MediaAssetsService } from './assets/media-assets.service';
import { ProcessAssetHandler } from './processing/process-asset.handler';
import { MediaRequestAcceptService } from './requests/media-request-accept.service';
import { MediaRequestNotifier } from './requests/media-request-notifier';
import { MediaRequestsController } from './requests/media-requests.controller';
import { MediaRequestsService } from './requests/media-requests.service';
import { MediaTasksListController } from './requests/media-tasks-list.controller';
import { MediaTasksListService } from './requests/media-tasks-list.service';
import { PublicBriefingService } from './requests/public-briefing.service';
import { PublicMediaRequestsController } from './requests/public-media-requests.controller';
import { RequestAttachmentsCleanup } from './requests/request-attachments.cleanup';
import { MediaLinksService } from './requests/request-links';
import { MediaFormTokenService } from './requests/request-tokens';
import { RequestTrackingService } from './requests/request-tracking.service';
import { MediaPieceTypesService } from './settings/media-piece-types.service';
import { MediaSettingsController } from './settings/media-settings.controller';
import { MediaTeamService } from './settings/media-team.service';
import { MediaWorkflowSettingsService } from './settings/media-workflow-settings.service';
import { MediaTaskHistoryService } from './tasks/media-task-history.service';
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
  imports: [AuthModule, AccessModule, TenantsModule],
  controllers: [
    // cada etapa acrescenta as suas linhas no fim deste bloco
    MediaUploadsController,
    MediaJobsController,
    MediaSettingsController,
    PublicMediaRequestsController,
    MediaRequestsController,
    MediaTasksListController,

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
    CryptoService,
    MediaTeamService,
    MediaPieceTypesService,
    MediaWorkflowSettingsService,
    MediaFormTokenService,
    MediaLinksService,
    MediaRequestNotifier,
    MediaRequestsService,
    PublicBriefingService,
    RequestAttachmentsCleanup,
    RequestTrackingService,
    MediaTaskHistoryService,
    MediaRequestAcceptService,
    MediaTasksListService,
  ],
  exports: [
    MediaJobRegistry,
    MediaRoutineRegistry,
    MediaWatermarkRegistry,
    MediaJobsService,
    MediaUploadService,
    MediaAssetsService,
    MediaPieceTypesService,
    MediaWorkflowSettingsService,
    MediaTeamService,
  ],
})
export class MediaModule {}
