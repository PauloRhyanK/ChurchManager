import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { MemberConsentPurpose, Prisma, type MediaFaceEnrollmentSource, type MediaFaceEnrollmentStatus } from '@prisma/client';
import sharp from 'sharp';
import { type Paged, pageArgs, toPaged } from '../../../../common/pagination';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import { MembersConsentsService } from '../../../members/members-consents.service';
import { MembersSettingsService } from '../../../members/members-settings.service';
import { parseDateOnly, type Actor } from '../../../members/members.shared';
import { MembersService } from '../../../members/members.service';
import { detectPrivateFileType, PrivateStorageService } from '../../../storage/private-storage.service';
import { ALBUM_TX } from '../photos.constants';
import { AlbumRecognitionService } from './album-recognition.service';
import type { ListFaceEnrollmentsQueryDto } from './dto/faces.dto';
import { FaceEngineGate, type FaceEngineConfig } from './engine/face-engine.provider';
import { REFERENCE_JPEG_QUALITY, REFERENCE_MAX_PX, REFERENCE_URL_SECONDS } from './face-constants';
import { FacePurgeService } from './face-purge.service';
import { checkReferenceFaces, isAdult, REFERENCE_REFUSAL } from './face-rules';
import { ReferencePhotosService } from './reference-photos.service';

const NOT_FOUND = 'Cadastro de rosto não encontrado.';
const ALREADY = 'Esta pessoa já tem rosto cadastrado.';
const BAD_IMAGE = 'Envie uma foto em JPEG, PNG ou WebP.';
/** Foto de celular cabe com folga; acima disto é arquivo feito para esgotar memória. */
const MAX_INPUT_PIXELS = 80_000_000;
const LOOKUP_LIMIT = 20;

const INCLUDE = {
  member: { select: { id: true, fullName: true, socialName: true, photoKey: true } },
} as const satisfies Prisma.MediaFaceEnrollmentInclude;
type EnrollmentWithMember = Prisma.MediaFaceEnrollmentGetPayload<{ include: typeof INCLUDE }>;

export interface FaceEnrollmentDto {
  id: string;
  member: { id: string; name: string; photoUrl: string | null };
  source: MediaFaceEnrollmentSource;
  status: MediaFaceEnrollmentStatus;
  /** URL assinada de 5 minutos. */
  referenceUrl: string | null;
  consent: { id: string; termVersion: string; method: string; grantedAt: string } | null;
  capturedBy: { id: string; name: string } | null;
  /** Quem conferiu o cadastro feito pelo site. */
  reviewedBy: { id: string; name: string } | null;
  rejectReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LookupPersonDto {
  id: string;
  name: string;
  photoUrl: string | null;
  isMinor: boolean;
  /** Sem data na ficha, o cadastro do rosto pede a data. */
  hasBirthDate: boolean;
  enrollmentStatus: MediaFaceEnrollmentStatus | null;
}

export const memberName = (m: { fullName: string; socialName: string | null }) => m.socialName || m.fullName;

/** Tipo pelos bytes, rotação corrigida, lado maior de até 1280 px e JPEG sem os dados do arquivo. */
export async function prepareReferencePhoto(file: Buffer): Promise<Buffer> {
  const type = detectPrivateFileType(file);
  if (!type || type === 'application/pdf') throw new BadRequestException(BAD_IMAGE);
  try {
    return await sharp(file, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: REFERENCE_MAX_PX, height: REFERENCE_MAX_PX, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: REFERENCE_JPEG_QUALITY })
      .toBuffer();
  } catch {
    throw new BadRequestException(BAD_IMAGE);
  }
}

/** Rosto de referência de quem autorizou a busca de fotos: um por pessoa, só maiores de 18. */
@Injectable()
export class FaceEnrollmentsService {
  /** Trocável nos testes. */
  prepare: (file: Buffer) => Promise<Buffer> = prepareReferencePhoto;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gate: FaceEngineGate,
    private readonly references: ReferencePhotosService,
    private readonly storage: PrivateStorageService,
    private readonly consents: MembersConsentsService,
    private readonly memberSettings: MembersSettingsService,
    private readonly members: MembersService,
    private readonly recognition: AlbumRecognitionService,
    private readonly purge: FacePurgeService,
    private readonly audit: AuditService,
  ) {}

  engineInfo(): { engine: FaceEngineConfig['engine']; enabled: boolean } {
    return { engine: this.gate.name, enabled: this.gate.enabled };
  }

  term(tenantId: string): Promise<{ version: string; text: string }> {
    return this.memberSettings.currentTerm(tenantId, MemberConsentPurpose.PHOTO_SEARCH);
  }

  async create(
    tenantId: string,
    actor: Actor,
    input: { memberId: string; method: 'IN_PERSON' | 'DOCUMENT'; birthDate?: string | null; file: Buffer | undefined },
  ): Promise<FaceEnrollmentDto> {
    this.gate.require();
    const { memberId } = input;
    const { declaredBirthDate } = await this.assertEligible(tenantId, memberId, input.birthDate);
    if ((await this.prisma.mediaFaceEnrollment.count({ where: { memberId } })) > 0) throw new ConflictException(ALREADY);
    const ref = await this.references.store(tenantId, await this.acceptReferencePhoto(input.file));
    let id: string;
    try {
      const consentId = await this.consentFor(tenantId, actor, memberId, input.method);
      id = await this.prisma.$transaction(async (tx) => {
        // Revogação já gravada aparece aqui; a que grava logo depois, `purgeIneligible` alcança.
        await tx.$executeRaw`SELECT 1 FROM member_consents WHERE id = ${consentId}::uuid FOR UPDATE`;
        const consent = await tx.memberConsent.findUnique({ where: { id: consentId }, select: { revokedAt: true } });
        if (!consent || consent.revokedAt) throw new ConflictException('A autorização da pessoa foi retirada.');
        await this.references.keep(tx, ref);
        const user = await tx.adminUser.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
        const row = await tx.mediaFaceEnrollment.create({
          data: {
            tenantId,
            memberId,
            consentId,
            source: 'PANEL',
            status: 'ACTIVE',
            photoKey: ref.photoKey,
            declaredBirthDate,
            capturedById: actor.id,
            capturedByName: user?.name || user?.email || null,
          },
        });
        await this.audit.record(
          {
            tenantId,
            actor,
            module: 'media',
            entityType: 'MediaFaceEnrollment',
            entityId: row.id,
            action: 'CREATE',
            meta: { memberId, source: 'PANEL', method: input.method },
          },
          tx,
        );
        return row.id;
      }, ALBUM_TX);
    } catch (err) {
      await this.references.discard(tenantId, ref);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(ALREADY);
      throw err;
    }
    await this.recognition.searchMember(tenantId, memberId);
    return this.get(tenantId, id);
  }

  /** A ficha manda; a data informada só vale quando a ficha não tem, e a ficha não é alterada. */
  async assertEligible(
    tenantId: string,
    memberId: string,
    birthDate?: string | null,
  ): Promise<{ declaredBirthDate: Date | null }> {
    const m = await this.prisma.member.findFirst({
      where: { id: memberId, tenantId },
      select: { birthDate: true, archivedAt: true, status: true },
    });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    if (m.archivedAt || m.status === 'DECEASED') {
      throw new UnprocessableEntityException('Pessoa arquivada ou falecida não pode ser cadastrada.');
    }
    const declaredBirthDate = m.birthDate ? null : (parseDateOnly(birthDate) ?? null);
    const birth = m.birthDate ?? declaredBirthDate;
    if (!birth) throw new UnprocessableEntityException('Informe a data de nascimento.');
    if (!isAdult(birth)) throw new UnprocessableEntityException('A busca por rosto é só para maiores de 18 anos.');
    return { declaredBirthDate };
  }

  /** Devolve o JPEG pronto para guardar; 422 com o motivo quando a foto não serve. */
  async acceptReferencePhoto(file: Buffer | undefined): Promise<Buffer> {
    if (!file?.length) throw new BadRequestException('Envie a foto.');
    const photo = await this.prepare(file);
    const refusal = checkReferenceFaces(await this.gate.require().inspect(photo));
    if (refusal) throw new UnprocessableEntityException({ code: refusal, message: REFERENCE_REFUSAL[refusal] });
    return photo;
  }

  /** A foto antiga é apagada antes de a nova valer: se o storage falhar, tudo fica como estava. */
  async replacePhoto(tenantId: string, actor: Actor, id: string, file: Buffer | undefined): Promise<FaceEnrollmentDto> {
    this.gate.require();
    const row = await this.loadOrThrow(tenantId, id);
    await this.assertEligible(tenantId, row.memberId, row.declaredBirthDate?.toISOString().slice(0, 10));
    const ref = await this.references.store(tenantId, await this.acceptReferencePhoto(file));
    try {
      await this.storage.deletePrivateObject(row.photoKey);
      await this.prisma.$transaction(async (tx) => {
        await this.references.keep(tx, ref);
        const { count } = await tx.mediaFaceEnrollment.updateMany({
          where: { id, tenantId, photoKey: row.photoKey },
          data: { photoKey: ref.photoKey },
        });
        if (count === 0) throw new NotFoundException(NOT_FOUND);
        await this.audit.record(
          {
            tenantId,
            actor,
            module: 'media',
            entityType: 'MediaFaceEnrollment',
            entityId: id,
            action: 'REPLACE_PHOTO',
            meta: { memberId: row.memberId },
          },
          tx,
        );
      }, ALBUM_TX);
    } catch (err) {
      await this.references.discard(tenantId, ref);
      throw err;
    }
    await this.recognition.searchMember(tenantId, row.memberId);
    return this.get(tenantId, id);
  }

  /** Quem apaga é o tratador registrado em Membros: revogar aqui ou na ficha dá no mesmo. */
  async revoke(tenantId: string, actor: Actor, id: string, reason: string): Promise<{ id: string; revoked: true }> {
    const { memberId, consentId } = await this.loadOrThrow(tenantId, id);
    const consent = await this.prisma.memberConsent.findFirst({ where: { id: consentId, tenantId, memberId, revokedAt: null } });
    if (consent) await this.consents.revoke(tenantId, actor, memberId, consentId, reason);
    else await this.purge.purgeMember(tenantId, memberId, actor);
    return { id, revoked: true };
  }

  async get(tenantId: string, id: string): Promise<FaceEnrollmentDto> {
    return (await this.toDtos([await this.loadOrThrow(tenantId, id)]))[0];
  }

  async list(tenantId: string, q: ListFaceEnrollmentsQueryDto): Promise<Paged<FaceEnrollmentDto>> {
    const where: Prisma.MediaFaceEnrollmentWhereInput = {
      tenantId,
      status: q.status,
      source: q.source,
      ...(q.q ? { member: { OR: nameContains(q.q) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mediaFaceEnrollment.findMany({ where, include: INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...pageArgs(q) }),
      this.prisma.mediaFaceEnrollment.count({ where }),
    ]);
    return toPaged(await this.toDtos(rows), total, q);
  }

  async lookup(tenantId: string, q: string): Promise<{ items: LookupPersonDto[] }> {
    const rows = await this.prisma.member.findMany({
      where: { tenantId, archivedAt: null, ...(q ? { OR: nameContains(q) } : {}) },
      select: {
        id: true,
        fullName: true,
        socialName: true,
        photoKey: true,
        birthDate: true,
        mediaFaceEnrollment: { select: { status: true } },
      },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      take: LOOKUP_LIMIT,
    });
    return {
      items: await Promise.all(
        rows.map(async (m) => ({
          id: m.id,
          name: memberName(m),
          photoUrl: await this.members.photoUrl(m.photoKey),
          isMinor: !!m.birthDate && !isAdult(m.birthDate),
          hasBirthDate: !!m.birthDate,
          enrollmentStatus: m.mediaFaceEnrollment?.status ?? null,
        })),
      ),
    };
  }

  private async loadOrThrow(tenantId: string, id: string): Promise<EnrollmentWithMember> {
    const row = await this.prisma.mediaFaceEnrollment.findFirst({ where: { id, tenantId }, include: INCLUDE });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** O que a pessoa já deu pela ficha vale; só registra outro quando não há. */
  private async consentFor(tenantId: string, actor: Actor, memberId: string, method: 'IN_PERSON' | 'DOCUMENT'): Promise<string> {
    const purpose = MemberConsentPurpose.PHOTO_SEARCH;
    const active = await this.prisma.memberConsent.findFirst({ where: { tenantId, memberId, purpose, revokedAt: null }, select: { id: true } });
    return (active ?? (await this.consents.grant(tenantId, actor, memberId, { purpose, method }))).id;
  }

  private async toDtos(rows: EnrollmentWithMember[]): Promise<FaceEnrollmentDto[]> {
    const consents = await this.prisma.memberConsent.findMany({
      where: { id: { in: rows.map((r) => r.consentId) } },
      select: { id: true, termVersion: true, method: true, grantedAt: true },
    });
    const byId = new Map(consents.map((c) => [c.id, c]));
    return Promise.all(
      rows.map(async (r) => {
        const c = byId.get(r.consentId);
        return {
          id: r.id,
          member: { id: r.member.id, name: memberName(r.member), photoUrl: await this.members.photoUrl(r.member.photoKey) },
          source: r.source,
          status: r.status,
          referenceUrl: await this.storage.getSignedUrl(r.photoKey, REFERENCE_URL_SECONDS).catch(() => null),
          consent: c ? { id: c.id, termVersion: c.termVersion, method: c.method, grantedAt: c.grantedAt.toISOString() } : null,
          capturedBy: r.capturedById ? { id: r.capturedById, name: r.capturedByName ?? '' } : null,
          reviewedBy: r.reviewedById ? { id: r.reviewedById, name: r.reviewedByName ?? '' } : null,
          rejectReason: r.rejectReason,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        };
      }),
    );
  }
}

const nameContains = (q: string): Prisma.MemberWhereInput[] => [
  { fullName: { contains: q, mode: 'insensitive' } },
  { socialName: { contains: q, mode: 'insensitive' } },
];
