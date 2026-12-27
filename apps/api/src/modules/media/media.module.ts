import { forwardRef, Logger, Module } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { FinancialModule } from '../financial/financial.module';
import { MembersModule } from '../members/members.module';
import { TenantsModule } from '../tenants/tenants.module';
import { AnnotationsService } from './approvals/annotations.service';
import { ApprovalAccessService } from './approvals/approval-access.service';
import { ApprovalFlowService } from './approvals/approval-flow.service';
import { ApprovalLibraryService } from './approvals/approval-library.service';
import { ApprovalLinksService } from './approvals/approval-links.service';
import { ApprovalNotifierService } from './approvals/approval-notifier.service';
import { ApprovalRoutines } from './approvals/approval-routines';
import { ApprovalStepsController } from './approvals/approval-steps.controller';
import { ApprovalSummaryService } from './approvals/approval-summary.service';
import { AssetEraser } from './approvals/asset-eraser';
import { DeliverableViewService } from './approvals/deliverable.view';
import { DeliverablesController } from './approvals/deliverables.controller';
import { DeliverablesService } from './approvals/deliverables.service';
import { PublicApprovalViewService } from './approvals/public-approval.view';
import { PublicApprovalsController } from './approvals/public-approvals.controller';
import { TaskUploadsController } from './approvals/task-uploads.controller';
import { MediaAssetsController } from './assets/media-assets.controller';
import { MediaAssetsService } from './assets/media-assets.service';
import { MediaInsightsController } from './insights/insights.controller';
import { MediaInsightsService } from './insights/insights.service';
import { MediaOverviewService } from './insights/overview.service';
import { LibraryActionsService } from './library/library-actions.service';
import { LibraryAssetsController } from './library/library-assets.controller';
import { LibraryAssetsService } from './library/library-assets.service';
import { LibraryDeleteService } from './library/library-delete.service';
import { MediaCollectionsController } from './library/media-collections.controller';
import { MediaCollectionsService } from './library/media-collections.service';
import { MediaTagsController } from './library/media-tags.controller';
import { MediaTagsService } from './library/media-tags.service';
import { AlbumCollectionService } from './photos/album-collection.service';
import { AlbumLifecycleService } from './photos/album-lifecycle.service';
import { AlbumNoticesService } from './photos/album-notices.service';
import { AlbumPhotoEraser } from './photos/album-photo-eraser.service';
import { AlbumPhotosService } from './photos/album-photos.service';
import { AlbumUploadsService } from './photos/album-uploads.service';
import { AlbumsController } from './photos/albums.controller';
import { AlbumsService } from './photos/albums.service';
import { AlbumRecognitionController } from './photos/faces/album-recognition.controller';
import { AlbumRecognitionService } from './photos/faces/album-recognition.service';
import { FACE_ENGINE, type FaceEngine } from './photos/faces/engine/face-engine';
import { buildFaceEngine, FaceEngineGate, readFaceEngineConfig } from './photos/faces/engine/face-engine.provider';
import { FaceEnrollmentsController } from './photos/faces/face-enrollments.controller';
import { FaceEnrollmentsService } from './photos/faces/face-enrollments.service';
import { FaceJobs } from './photos/faces/face-jobs';
import { FacePurgeService } from './photos/faces/face-purge.service';
import { PersonMatchesController } from './photos/faces/person-matches.controller';
import { PersonMatchesService } from './photos/faces/person-matches.service';
import { ReferencePhotosService } from './photos/faces/reference-photos.service';
import { AlbumOfferController } from './photos/offer/album-offer.controller';
import { MediaAlbumClosingService } from './photos/offer/media-album-closing.service';
import { MediaAlbumOfferService } from './photos/offer/media-album-offer.service';
import { MediaPhotoNoticesService } from './photos/offer/media-photo-notices.service';
import { MediaPhotoOrdersService } from './photos/offer/media-photo-orders.service';
import { MediaPhotoPackagesService } from './photos/offer/media-photo-packages.service';
import { MediaPhotoZipService } from './photos/offer/media-photo-zip.service';
import { PhotoOfferRegistrar } from './photos/offer/photo-offer.registrar';
import { PhotoSettingsController } from './photos/photo-settings.controller';
import { PhotoSettingsService } from './photos/photo-settings.service';
import { PublicMediaPhotosController } from './photos/site/public-media-photos.controller';
import { FaceEnrollmentReviewService } from './photos/site/face-enrollment-review.service';
import { SiteEnrollmentService } from './photos/site/site-enrollment.service';
import { SitePhotosService } from './photos/site/site-photos.service';
import { AlbumRoutine } from './photos/worker/album-routine';
import { CloseAlbumProcessor } from './photos/worker/close-album.processor';
import { PhotosWorkerRegistrar } from './photos/worker/photos-worker.registrar';
import { RewatermarkProcessor } from './photos/worker/rewatermark.processor';
import { ProcessAssetHandler } from './processing/process-asset.handler';
import { MediaRequestAcceptService } from './requests/media-request-accept.service';
import { MediaRequestNotifier } from './requests/media-request-notifier';
import { MediaRequestsController } from './requests/media-requests.controller';
import { MediaRequestsService } from './requests/media-requests.service';
import { PublicBriefingService } from './requests/public-briefing.service';
import { PublicMediaRequestsController } from './requests/public-media-requests.controller';
import { RequestAttachmentsCleanup } from './requests/request-attachments.cleanup';
import { MediaLinksService } from './requests/request-links';
import { MediaFormTokenService } from './requests/request-tokens';
import { RequestTrackingService } from './requests/request-tracking.service';
import { MediaRuleRunnerService } from './rules/media-rule-runner.service';
import { MediaRulesController } from './rules/media-rules.controller';
import { MediaRulesService } from './rules/media-rules.service';
import { MediaPieceTypesService } from './settings/media-piece-types.service';
import { MediaSettingsController } from './settings/media-settings.controller';
import { MediaTeamService } from './settings/media-team.service';
import { MediaWorkflowSettingsService } from './settings/media-workflow-settings.service';
import { MediaTaskHistoryService } from './tasks/media-task-history.service';
import { TaskActivityService } from './tasks/task-activity.service';
import { TaskApprovalSummary } from './tasks/task-approval-summary';
import { TaskChecklistService } from './tasks/task-checklist.service';
import { TaskDueRoutine } from './tasks/task-due-routine';
import { TaskMaterialsService } from './tasks/task-materials.service';
import { TaskNotificationsService } from './tasks/task-notifications.service';
import { TasksController } from './tasks/tasks.controller';
import { TasksReadService } from './tasks/tasks-read.service';
import { TasksService } from './tasks/tasks.service';
import { MediaUploadService } from './upload/media-upload.service';
import { MediaUploadsController } from './upload/media-uploads.controller';
import { BatchTokenService } from './upload-links/batch-token.service';
import { PublicUploadLinksController } from './upload-links/public-upload-links.controller';
import { PublicUploadService } from './upload-links/public-upload.service';
import { UploadBatchesRoutine } from './upload-links/upload-batches.routine';
import { UploadBatchesController } from './upload-links/upload-batches.controller';
import { UploadBatchesService } from './upload-links/upload-batches.service';
import { UploadLinksController } from './upload-links/upload-links.controller';
import { UploadLinksService } from './upload-links/upload-links.service';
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
  imports: [AuthModule, AccessModule, TenantsModule, MembersModule, forwardRef(() => FinancialModule)],
  controllers: [
    // cada etapa acrescenta as suas linhas no fim deste bloco
    MediaUploadsController,
    MediaJobsController,
    MediaCollectionsController,
    MediaTagsController,
    LibraryAssetsController,
    MediaSettingsController,
    PublicMediaRequestsController,
    MediaRequestsController,
    TasksController,
    UploadLinksController,
    PublicUploadLinksController,
    UploadBatchesController,
    AlbumsController,
    AlbumOfferController,
    PhotoSettingsController,
    DeliverablesController,
    TaskUploadsController,
    ApprovalStepsController,
    PublicApprovalsController,
    MediaRulesController,
    MediaInsightsController,
    FaceEnrollmentsController,
    AlbumRecognitionController,
    PersonMatchesController,
    PublicMediaPhotosController,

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
    TaskApprovalSummary,
    TasksReadService,
    TaskActivityService,
    TasksService,
    TaskChecklistService,
    TaskMaterialsService,
    TaskNotificationsService,
    TaskDueRoutine,
    BatchTokenService,
    UploadLinksService,
    PublicUploadService,
    UploadBatchesRoutine,
    UploadBatchesService,
    AlbumsService,
    AlbumUploadsService,
    AlbumCollectionService,
    AlbumPhotoEraser,
    AlbumPhotosService,
    PhotoSettingsService,
    AlbumNoticesService,
    AlbumLifecycleService,
    RewatermarkProcessor,
    CloseAlbumProcessor,
    AlbumRoutine,
    PhotosWorkerRegistrar,
    ApprovalAccessService,
    AssetEraser,
    DeliverableViewService,
    DeliverablesService,
    ApprovalLibraryService,
    ApprovalLinksService,
    ApprovalNotifierService,
    ApprovalFlowService,
    AnnotationsService,
    PublicApprovalViewService,
    ApprovalSummaryService,
    ApprovalRoutines,
    MediaRulesService,
    MediaRuleRunnerService,
    MediaOverviewService,
    MediaInsightsService,
    {
      provide: FACE_ENGINE,
      useFactory: () => {
        const cfg = readFaceEngineConfig(process.env);
        if (cfg.problem) new Logger('FaceEngine').error(`${cfg.problem} Reconhecimento desligado.`);
        return buildFaceEngine(cfg);
      },
    },
    {
      provide: FaceEngineGate,
      useFactory: (engine: FaceEngine | null) => new FaceEngineGate(engine, readFaceEngineConfig(process.env)),
      inject: [FACE_ENGINE],
    },
    FacePurgeService,
    AlbumRecognitionService,
    ReferencePhotosService,
    FaceEnrollmentsService,
    PersonMatchesService,
    FaceJobs,
    MediaPhotoNoticesService,
    MediaPhotoPackagesService,
    MediaPhotoOrdersService,
    MediaPhotoZipService,
    SiteEnrollmentService,
    FaceEnrollmentReviewService,
    SitePhotosService,
    MediaAlbumOfferService,
    MediaAlbumClosingService,
    PhotoOfferRegistrar,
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
    MediaPieceTypesService,
    MediaWorkflowSettingsService,
    MediaTeamService,
    MediaPhotoOrdersService,
  ],
})
export class MediaModule {}
