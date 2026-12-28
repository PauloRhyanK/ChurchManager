import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';
import { MediaJobRegistry } from '../../worker/media-job.registry';
import { MediaRoutineRegistry } from '../../worker/media-routine.registry';
import { FaceEnrollmentReviewService } from '../site/face-enrollment-review.service';
import { MediaAlbumClosingService } from './media-album-closing.service';
import { MediaPhotoNoticesService } from './media-photo-notices.service';
import { MediaPhotoOrdersService } from './media-photo-orders.service';
import { MediaPhotoPackagesService } from './media-photo-packages.service';
import { MediaPhotoZipService, ZIP_JOB_TIMEOUT_MS } from './media-photo-zip.service';
import { JOB_BUILD_PHOTO_ZIP, JOB_CANCEL_PHOTO_CHARGE, JOB_DROP_PHOTO_ZIP, JOB_PHOTO_NOTICE } from './photo-offer.constants';

const payloadOf = <T>(job: MediaJob) => job.payload as unknown as T;

/** Liga os jobs e as rotinas da oferta das fotos ao worker da mídia. */
@Injectable()
export class PhotoOfferRegistrar implements OnModuleInit {
  private readonly logger = new Logger(PhotoOfferRegistrar.name);

  constructor(
    private readonly registry: MediaJobRegistry,
    private readonly routines: MediaRoutineRegistry,
    private readonly notices: MediaPhotoNoticesService,
    private readonly packages: MediaPhotoPackagesService,
    private readonly orders: MediaPhotoOrdersService,
    private readonly zips: MediaPhotoZipService,
    private readonly review: FaceEnrollmentReviewService,
    private readonly closing: MediaAlbumClosingService,
  ) {}

  onModuleInit(): void {
    this.registry.register(JOB_PHOTO_NOTICE, (job) => this.notices.handle(job));
    this.registry.register(JOB_CANCEL_PHOTO_CHARGE, (job) =>
      this.packages.cancelCharge(job.tenantId, payloadOf<{ asaasPaymentId: string }>(job).asaasPaymentId),
    );
    this.registry.register(JOB_DROP_PHOTO_ZIP, (job) => this.packages.dropZip(job.tenantId, payloadOf<{ key: string }>(job).key));
    this.registry.register(JOB_BUILD_PHOTO_ZIP, (job) => this.zips.build(job), { timeoutMs: ZIP_JOB_TIMEOUT_MS });
    this.routines.register('photos-sync-packages', 5, () =>
      this.packages.syncPublished((albumId, err) => this.logger.error(`Pacotes do álbum ${albumId}: ${err.message}`)),
    );
    this.routines.register('photos-orders', 15, async () => {
      await this.orders.expireAndRepair();
    });
    this.routines.register('photos-auto-close', 30, async () => {
      await this.closing.autoClose();
    });
    this.routines.register('photos-last-days', 60, async () => {
      await this.closing.lastDays();
    });
    this.routines.register('photos-purge-downloads', 24 * 60, async () => {
      await this.closing.purgeExpiredDownloads();
    });
    this.routines.register('photos-enrollments-pending', 60, () => this.review.notifyPending());
    this.routines.register('photos-rejected-enrollments', 24 * 60, async () => {
      await this.review.purgeRejected();
    });
    this.routines.register('photos-zip-cleanup', 24 * 60, async () => {
      await this.zips.cleanup();
    });
  }
}
