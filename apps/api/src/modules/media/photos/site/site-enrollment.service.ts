import {
  BadRequestException, ConflictException, HttpException, Injectable, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { MediaFaceEnrollment } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import { MembersConsentsService } from '../../../members/members-consents.service';
import { MembersSettingsService } from '../../../members/members-settings.service';
import { SITE_ACTOR } from '../../../members/members.shared';
import type { ReadySiteIdentity } from '../../../members/site/site-identity';
import { isAdult, isUniqueError, minorError, parseBirthDate } from '../../../members/site/site-rules';
import { FaceEngineGate } from '../faces/engine/face-engine.provider';
import { FaceEnrollmentsService } from '../faces/face-enrollments.service';
import { FacePurgeService } from '../faces/face-purge.service';
import { ReferencePhotosService } from '../faces/reference-photos.service';
import { ALBUM_TX } from '../photos.constants';

export type SiteEnrollmentView = {
  status: 'NONE' | 'PENDING_REVIEW' | 'ACTIVE' | 'REJECTED';
  rejectReason: string | null;
  updatedAt: string | null;
};

const PURPOSE = 'PHOTO_SEARCH' as const;
const already = () => new ConflictException({ code: 'ALREADY_ENROLLED', message: 'Seu rosto já está cadastrado.' });

const toView = (row: MediaFaceEnrollment | null): SiteEnrollmentView => ({
  status: row?.status ?? 'NONE',
  rejectReason: row?.status === 'REJECTED' ? row.rejectReason : null,
  updatedAt: row?.updatedAt.toISOString() ?? null,
});

/** "Encontrar minhas fotos" pelo site: a própria pessoa autoriza e manda a foto; a equipe confere antes de valer. */
@Injectable()
export class SiteEnrollmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gate: FaceEngineGate,
    private readonly references: ReferencePhotosService,
    private readonly enrollments: FaceEnrollmentsService,
    private readonly memberSettings: MembersSettingsService,
    private readonly consents: MembersConsentsService,
    private readonly purge: FacePurgeService,
    private readonly audit: AuditService,
  ) {}

  async view(tenantId: string, memberId: string): Promise<SiteEnrollmentView> {
    return toView(await this.prisma.mediaFaceEnrollment.findFirst({ where: { tenantId, memberId } }));
  }

  async create(
    who: ReadySiteIdentity,
    input: { termVersion: string; birthDate?: string; file: Buffer | undefined },
  ): Promise<{ enrollment: SiteEnrollmentView }> {
    this.gate.require();
    const { tenant, member } = who;
    const scope = { tenantId: tenant.id, memberId: member.id };
    const current = await this.prisma.mediaFaceEnrollment.findFirst({ where: scope });
    if (current && current.status !== 'REJECTED') throw already();
    if ((await this.memberSettings.currentTerm(tenant.id, PURPOSE)).version !== input.termVersion) {
      throw new ConflictException({ code: 'TERM_CHANGED', message: 'O termo mudou. Leia de novo antes de aceitar.' });
    }
    const declaredBirthDate = this.declaredBirth(member.birthDate, input.birthDate);
    const ref = await this.references.store(tenant.id, await this.acceptPhoto(input.file));
    try {
      const consentId = await this.consentFor(tenant.id, member.id, input.termVersion);
      const row = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM member_consents WHERE id = ${consentId}::uuid FOR UPDATE`;
        const consent = await tx.memberConsent.findUnique({ where: { id: consentId }, select: { revokedAt: true } });
        if (!consent || consent.revokedAt) throw new ConflictException('A autorização acabou de ser retirada.');
        await this.references.keep(tx, ref);
        const data = { consentId, source: 'SITE', status: 'PENDING_REVIEW', photoKey: ref.photoKey, declaredBirthDate } as const;
        let saved: MediaFaceEnrollment;
        if (current) {
          const { count } = await tx.mediaFaceEnrollment.updateMany({
            where: { id: current.id, status: 'REJECTED', photoKey: current.photoKey },
            data: { ...data, capturedById: null, capturedByName: null, reviewedById: null, reviewedByName: null, reviewedAt: null, rejectReason: null },
          });
          if (count === 0) throw already();
          await this.references.dropLater(tx, tenant.id, current.photoKey);
          saved = await tx.mediaFaceEnrollment.findUniqueOrThrow({ where: { id: current.id } });
        } else {
          saved = await tx.mediaFaceEnrollment.create({ data: { ...scope, ...data } });
        }
        await this.audit.record(
          {
            tenantId: tenant.id,
            actor: SITE_ACTOR,
            module: 'media',
            entityType: 'MediaFaceEnrollment',
            entityId: saved.id,
            action: 'CREATE',
            meta: { memberId: member.id, source: 'SITE' },
          },
          tx,
        );
        return saved;
      }, ALBUM_TX);
      return { enrollment: toView(row) };
    } catch (err) {
      await this.references.discard(tenant.id, ref);
      if (isUniqueError(err)) throw already();
      throw err;
    }
  }

  /** Vale para menores também: retirar a autorização nunca depende da idade. */
  async remove(who: ReadySiteIdentity): Promise<{ enrollment: SiteEnrollmentView }> {
    const tenantId = who.tenant.id;
    const memberId = who.member.id;
    const live = await this.prisma.memberConsent.findMany({ where: { tenantId, memberId, purpose: PURPOSE, revokedAt: null }, select: { id: true } });
    try {
      for (const { id } of live) {
        await this.consents.revokeWithoutUser(tenantId, memberId, id, { reason: 'Retirado pela pessoa, no site', actorName: SITE_ACTOR.name });
      }
      // Cadastro que sobrou sem consentimento vigente também sai.
      if ((await this.prisma.mediaFaceEnrollment.count({ where: { tenantId, memberId } })) > 0) {
        await this.purge.purgeMember(tenantId, memberId, SITE_ACTOR);
      }
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) throw err;
      throw new ServiceUnavailableException({ code: 'NOT_COMPLETED', message: 'Não foi possível concluir a retirada. Tente de novo em instantes.' });
    }
    return { enrollment: await this.view(tenantId, memberId) };
  }

  /** A ficha manda; a data informada só vale quando ela não tem, e a ficha não é alterada. */
  private declaredBirth(onFile: Date | null, informed: string | undefined): Date | null {
    const declared = !onFile && informed ? parseBirthDate(informed) : null;
    const birth = onFile ?? declared;
    if (!birth) throw new UnprocessableEntityException({ code: 'BIRTH_DATE_REQUIRED', message: 'Informe sua data de nascimento.' });
    if (!isAdult(birth)) throw minorError();
    return declared;
  }

  private async acceptPhoto(file: Buffer | undefined): Promise<Buffer> {
    try {
      return await this.enrollments.acceptReferencePhoto(file);
    } catch (err) {
      if (err instanceof UnprocessableEntityException || err instanceof BadRequestException) {
        throw new UnprocessableEntityException({ code: 'PHOTO_REJECTED', message: err.message });
      }
      throw err;
    }
  }

  /** O que já vale na ficha serve; depois de uma recusa a pessoa não precisa aceitar de novo. */
  private async consentFor(tenantId: string, memberId: string, termVersion: string): Promise<string> {
    const live = () =>
      this.prisma.memberConsent.findFirst({ where: { tenantId, memberId, purpose: PURPOSE, revokedAt: null }, select: { id: true } });
    const found = await live();
    if (found) return found.id;
    try {
      return (await this.consents.grantByMember(tenantId, memberId, { purpose: PURPOSE, termVersion })).id;
    } catch (err) {
      // Dois envios ao mesmo tempo: o outro já registrou.
      const now = err instanceof ConflictException ? await live() : null;
      if (!now) throw err;
      return now.id;
    }
  }
}
