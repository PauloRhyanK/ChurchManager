import { Injectable, OnModuleInit } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';
import { MediaJobRegistry } from '../../worker/media-job.registry';
import { MediaRoutineRegistry } from '../../worker/media-routine.registry';
import { AlbumRecognitionService } from './album-recognition.service';
import {
  FACE_JOB_ATTEMPTS,
  FACES_ORPHANS_MINUTES,
  FACES_ROUTINE_MINUTES,
  JOB_DROP_FACE_REF,
  JOB_INDEX_PHOTO_FACES,
  JOB_MATCH_MEMBER_ALBUM,
  JOB_PURGE_ALBUM_FACES,
  JOB_UNINDEX_PHOTOS,
} from './face-constants';
import { FacePurgeService, type PurgeReason } from './face-purge.service';
import { ReferencePhotosService } from './reference-photos.service';

/** O worker soma `attempts` ao reivindicar o job. */
export const isLastAttempt = (job: Pick<MediaJob, 'attempts'>): boolean => job.attempts >= FACE_JOB_ATTEMPTS;
const payloadOf = <T>(job: MediaJob) => job.payload as T;

/**
 * Liga o reconhecimento ao worker da mídia. Os jobs vão sem `assetId` (o id da foto fica no
 * payload): falha ao ler um rosto não pode marcar o arquivo da foto como falho.
 */
@Injectable()
export class FaceJobs implements OnModuleInit {
  constructor(
    private readonly registry: MediaJobRegistry,
    private readonly routines: MediaRoutineRegistry,
    private readonly recognition: AlbumRecognitionService,
    private readonly purge: FacePurgeService,
    private readonly references: ReferencePhotosService,
  ) {}

  onModuleInit(): void {
    this.registry.register(JOB_INDEX_PHOTO_FACES, (job) => {
      const { albumId, albumPhotoId } = payloadOf<{ albumId: string; albumPhotoId: string }>(job);
      return this.recognition.indexPhoto(job.tenantId, albumId, albumPhotoId, isLastAttempt(job));
    });
    this.registry.register(JOB_MATCH_MEMBER_ALBUM, (job) => {
      const { albumId, memberId, counted } = payloadOf<{ albumId: string; memberId: string; counted: boolean }>(job);
      return this.recognition.matchMember(job.tenantId, albumId, memberId, { counted, last: isLastAttempt(job) });
    });
    this.registry.register(JOB_UNINDEX_PHOTOS, (job) => {
      const { albumId, engineFaceIds } = payloadOf<{ albumId: string; engineFaceIds: string[] }>(job);
      return this.purge.unindex(job.tenantId, albumId, engineFaceIds);
    });
    this.registry.register(JOB_PURGE_ALBUM_FACES, async (job) => {
      const { albumId, reason } = payloadOf<{ albumId: string; reason: PurgeReason }>(job);
      await this.purge.purgeAlbum(job.tenantId, albumId, reason);
    });
    this.registry.register(JOB_DROP_FACE_REF, (job) =>
      this.references.dropIfUnused(job.tenantId, payloadOf<{ photoKey: string }>(job).photoKey),
    );
    this.routines.register('faces-purge-expired', FACES_ROUTINE_MINUTES, async () => {
      await this.references.resumeDrops();
      await this.purge.purgeIneligible();
      await this.purge.enqueueExpired();
      await this.recognition.failStalled();
      await this.purge.resumeRemovals();
    });
    this.routines.register('faces-orphan-collections', FACES_ORPHANS_MINUTES, async () => {
      await this.purge.deleteOrphanCollections();
    });
  }
}
