import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import type { AuthUser } from '../../../auth/auth-user';
import { MembersConsentsService } from '../../../members/members-consents.service';
import { MediaUploadService } from '../../upload/media-upload.service';
import { AlbumRecognitionService } from '../faces/album-recognition.service';
import { FaceEnrollmentsService } from '../faces/face-enrollments.service';
import { FacePurgeService } from '../faces/face-purge.service';
import { MediaPhotoNoticesService } from '../offer/media-photo-notices.service';
import { JOB_PHOTO_NOTICE, PHOTO_REJECTED_ENROLLMENT_DAYS } from '../offer/photo-offer.constants';
import { ALBUM_TX } from '../photos.constants';

const HOUR_MS = 3_600_000;
const SYSTEM = { name: 'Sistema' };

/** Conferência dos cadastros feitos pelo site: a foto é mesmo da pessoa da ficha? */
@Injectable()
export class FaceEnrollmentReviewService {
  private readonly logger = new Logger(FaceEnrollmentReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly enrollments: FaceEnrollmentsService,
    private readonly recognition: AlbumRecognitionService,
    private readonly notices: MediaPhotoNoticesService,
    private readonly uploads: MediaUploadService,
    private readonly consents: MembersConsentsService,
    private readonly purge: FacePurgeService,
    private readonly audit: AuditService,
  ) {}

  async approve(user: AuthUser, id: string): Promise<void> {
    const row = await this.loadOrThrow(user.tenantId, id);
    // A ficha pode ter mudado desde o envio.
    await this.enrollments.assertEligible(user.tenantId, row.memberId, row.declaredBirthDate?.toISOString().slice(0, 10));
    await this.decide(user, row, 'APPROVE', { status: 'ACTIVE', rejectReason: null }, async (tx) => {
      const live = await tx.memberConsent.count({ where: { id: row.consentId, revokedAt: null } });
      if (live === 0) throw new ConflictException('A pessoa retirou a autorização.');
      await this.recognition.searchMember(user.tenantId, row.memberId, tx);
    });
  }

  async reject(user: AuthUser, id: string, reason: string): Promise<void> {
    const row = await this.loadOrThrow(user.tenantId, id);
    await this.decide(user, row, 'REJECT', { status: 'REJECTED', rejectReason: reason }, (tx) =>
      this.notices.enqueue(user.tenantId, { kind: 'ENROLLMENT_REJECTED', memberId: row.memberId, reason }, tx),
    );
  }

  /** Rotina: recusado e não refeito em 30 dias. A foto é dado biométrico e não fica sem uso. */
  async purgeRejected(now = new Date()): Promise<{ purged: number }> {
    const rows = await this.prisma.mediaFaceEnrollment.findMany({
      where: { status: 'REJECTED', reviewedAt: { lt: new Date(now.getTime() - PHOTO_REJECTED_ENROLLMENT_DAYS * 24 * HOUR_MS) } },
      select: { id: true, tenantId: true, memberId: true },
    });
    let purged = 0;
    for (const { id, tenantId, memberId } of rows) {
      try {
        const live = await this.prisma.memberConsent.findMany({ where: { tenantId, memberId, purpose: 'PHOTO_SEARCH', revokedAt: null }, select: { id: true } });
        for (const consent of live) {
          await this.consents.revokeWithoutUser(tenantId, memberId, consent.id, { reason: 'Cadastro do rosto recusado e não refeito', actorName: SYSTEM.name });
        }
        if (live.length === 0) await this.purge.purgeMember(tenantId, memberId, SYSTEM);
        purged += 1;
      } catch (err) {
        this.logger.error(`Cadastro recusado ${id} não apagado: ${(err as Error).message}`);
      }
    }
    return { purged };
  }

  /** Rotina: no máximo um e-mail por hora por igreja, e só se chegou cadastro depois do último. */
  async notifyPending(now = new Date()): Promise<void> {
    const waiting = await this.prisma.mediaFaceEnrollment.groupBy({
      by: ['tenantId'],
      where: { status: 'PENDING_REVIEW' },
      _count: { _all: true },
      _max: { updatedAt: true },
    });
    for (const { tenantId, _count, _max } of waiting) {
      const last = await this.prisma.mediaJob.findFirst({
        where: { tenantId, type: JOB_PHOTO_NOTICE, payload: { path: ['kind'], equals: 'ENROLLMENTS_PENDING' } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (last && (last.createdAt.getTime() > now.getTime() - HOUR_MS || _max.updatedAt! <= last.createdAt)) continue;
      await this.notices.enqueue(tenantId, { kind: 'ENROLLMENTS_PENDING', count: _count._all });
    }
  }

  private async loadOrThrow(tenantId: string, id: string) {
    const row = await this.prisma.mediaFaceEnrollment.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Cadastro de rosto não encontrado.');
    return row;
  }

  /** Condicionada à foto que a pessoa viu na tela: enviada outra, a decisão não vale para ela. */
  private async decide(
    user: AuthUser,
    row: { id: string; memberId: string; photoKey: string },
    action: 'APPROVE' | 'REJECT',
    data: Prisma.MediaFaceEnrollmentUpdateManyMutationInput,
    also: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    const reviewer = await this.uploads.uploader(user);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaFaceEnrollment.updateMany({
        where: { id: row.id, tenantId: user.tenantId, status: 'PENDING_REVIEW', photoKey: row.photoKey },
        data: { ...data, reviewedById: reviewer.id, reviewedByName: reviewer.name, reviewedAt: new Date() },
      });
      if (count === 0) throw new ConflictException('Este cadastro já foi conferido. Recarregue a página.');
      await also(tx);
      await this.audit.record(
        {
          tenantId: user.tenantId,
          actor: { id: user.userId },
          module: 'media',
          entityType: 'MediaFaceEnrollment',
          entityId: row.id,
          action,
          meta: { memberId: row.memberId, ...(action === 'REJECT' ? { reason: data.rejectReason } : {}) },
        },
        tx,
      );
    }, ALBUM_TX);
  }
}
