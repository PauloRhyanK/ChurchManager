import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MemberConsentPurpose } from '@prisma/client';
import { CryptoService } from '../../../common/crypto.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  PRIVATE_IMAGE_AND_PDF_TYPES,
  PRIVATE_STORAGE_UNAVAILABLE_MESSAGE,
  PrivateStorageService,
} from '../../storage/private-storage.service';
import { MembersService } from '../members.service';
import { MembersSettingsService } from '../members-settings.service';
import { MembersTimelineService } from '../members-timeline.service';
import { Actor, MODULE, parseDateOnly } from '../members.shared';
import { EnrollFaceDto, FaceConsentDto, IdentifyFaceDto, RecordFaceUseDto } from './members-face.dto';
import { dot, meanVector, normalize } from './members-face.math';
import { recordFaceUse } from './members-face.record';

export const FACE_FOLDER = 'members/face';
export const CONSENT_DOC_FOLDER = 'members/consent';
const MIN_SAMPLES = 3;
const MAX_SAMPLES = 5;
const MIN_AGE = 18;
const CACHE_TTL_MS = 60_000;
const DEFAULT_THRESHOLD = 0.6;

interface CachedProfile {
  memberId: string;
  dim: number;
  vec: Float32Array;
}
interface CacheEntry {
  at: number;
  profiles: CachedProfile[];
}

function ageOn(birth: Date, now = new Date()): number {
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

function parseJson(text: string | undefined, what: string): unknown {
  try {
    return JSON.parse(text ?? '');
  } catch {
    throw new BadRequestException(`${what} em formato inválido.`);
  }
}

@Injectable()
export class MembersFaceService {
  private readonly logger = new Logger(MembersFaceService.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: PrivateStorageService,
    private readonly crypto: CryptoService,
    private readonly timeline: MembersTimelineService,
    private readonly settings: MembersSettingsService,
    private readonly members: MembersService,
  ) {}

  private invalidate(tenantId: string) {
    this.cache.delete(tenantId);
  }

  private requireStorage() {
    if (!this.storage.isConfigured()) throw new ServiceUnavailableException(PRIVATE_STORAGE_UNAVAILABLE_MESSAGE);
  }

  /** Só maiores de 18 anos; sem data de nascimento, bloqueia. */
  private async assertAdult(tenantId: string, memberId: string) {
    const m = await this.prisma.member.findFirst({ where: { id: memberId, tenantId }, select: { id: true, birthDate: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    if (!m.birthDate) {
      throw new BadRequestException('Informe a data de nascimento na ficha: dados faciais só para maiores de 18 anos.');
    }
    if (ageOn(m.birthDate) < MIN_AGE) {
      throw new BadRequestException('Dados faciais só podem ser cadastrados para maiores de 18 anos.');
    }
  }

  private async userName(id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    const u = await this.prisma.adminUser.findUnique({ where: { id }, select: { name: true, email: true } });
    return u?.name || u?.email || null;
  }

  // ---------- consentimento ----------

  async grantConsent(tenantId: string, actor: Actor, memberId: string, dto: FaceConsentDto, file: Buffer | undefined) {
    await this.assertAdult(tenantId, memberId);
    const active = await this.prisma.memberConsent.findFirst({
      where: { tenantId, memberId, purpose: MemberConsentPurpose.BIOMETRICS, revokedAt: null },
      select: { id: true },
    });
    if (active) throw new ConflictException('Já existe um consentimento vigente para dados faciais.');
    const term = await this.settings.currentTerm(tenantId, MemberConsentPurpose.BIOMETRICS);
    const grantedAt = dto.grantedAt ? (parseDateOnly(dto.grantedAt) as Date) : new Date();
    const collectedBy = await this.userName(actor.id);

    let documentKey: string | null = null;
    if (file && file.length > 0) {
      documentKey = (
        await this.storage.uploadPrivateFile({
          tenantId,
          folder: CONSENT_DOC_FOLDER,
          body: file,
          accept: PRIVATE_IMAGE_AND_PDF_TYPES,
        })
      ).key;
    }
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const c = await tx.memberConsent.create({
          data: {
            tenantId,
            memberId,
            purpose: MemberConsentPurpose.BIOMETRICS,
            termVersion: term.version,
            termText: term.text,
            method: dto.method,
            documentKey,
            grantedAt,
            collectedById: actor.id,
            collectedBy,
          },
        });
        await this.timeline.add(tx, tenantId, memberId, actor, {
          kind: 'CONSENT_GRANTED',
          title: 'Consentimento registrado: Dados faciais',
        });
        await this.audit.record(
          {
            tenantId,
            actor,
            module: MODULE,
            entityType: 'MemberConsent',
            entityId: c.id,
            action: 'CREATE',
            meta: { memberId, purpose: 'BIOMETRICS', method: dto.method, signedDocument: !!documentKey },
          },
          tx,
        );
        return c.id;
      });
      return { id };
    } catch (e) {
      if (documentKey) await this.storage.deletePrivateObject(documentKey).catch(() => undefined);
      throw e;
    }
  }

  // ---------- cadastro ----------

  async enroll(tenantId: string, actor: Actor, memberId: string, dto: EnrollFaceDto, files: { buffer: Buffer }[]) {
    this.requireStorage();
    await this.assertAdult(tenantId, memberId);
    const consent = await this.prisma.memberConsent.findFirst({
      where: { tenantId, memberId, purpose: MemberConsentPurpose.BIOMETRICS, revokedAt: null },
      orderBy: { grantedAt: 'desc' },
      select: { id: true },
    });
    if (!consent) throw new ConflictException('Registre o consentimento de dados faciais antes de cadastrar o rosto.');

    if (files.length < MIN_SAMPLES || files.length > MAX_SAMPLES) {
      throw new BadRequestException(`Envie de ${MIN_SAMPLES} a ${MAX_SAMPLES} fotos do rosto.`);
    }
    const raw = parseJson(dto.embeddings, 'Vetores');
    if (!Array.isArray(raw) || raw.length !== files.length) {
      throw new BadRequestException('Envie um vetor para cada foto.');
    }
    const vectors = raw as unknown[];
    const dim = Array.isArray(vectors[0]) ? (vectors[0] as unknown[]).length : 0;
    if (dim < 64 || dim > 2048) throw new BadRequestException('Vetor facial inválido.');
    for (const v of vectors) {
      if (!Array.isArray(v) || v.length !== dim || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        throw new BadRequestException('Vetor facial inválido.');
      }
    }
    const nums = vectors as number[][];
    let qualities: (number | null)[] = nums.map(() => null);
    if (dto.qualities) {
      const q = parseJson(dto.qualities, 'Qualidades');
      if (Array.isArray(q) && q.length === nums.length) {
        qualities = q.map((x) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : null));
      }
    }

    const uploaded: string[] = [];
    try {
      for (const f of files) {
        const r = await this.storage.uploadPrivateFile({
          tenantId,
          folder: FACE_FOLDER,
          body: f.buffer,
          accept: ['image/jpeg'],
        });
        uploaded.push(r.key);
      }
      const mean = meanVector(nums);
      const previous = await this.prisma.memberFaceProfile.findUnique({
        where: { memberId },
        select: { id: true, samples: { select: { photoKey: true } } },
      });
      await this.prisma.$transaction(async (tx) => {
        if (previous) await tx.memberFaceProfile.delete({ where: { id: previous.id } });
        const profile = await tx.memberFaceProfile.create({
          data: {
            tenantId,
            memberId,
            consentId: consent.id,
            modelName: dto.modelName,
            modelVersion: dto.modelVersion,
            embeddingDim: dim,
            embeddingEnc: this.crypto.encrypt(JSON.stringify(Array.from(mean))),
            enrolledById: actor.id,
            enrolledAt: new Date(),
            samples: {
              create: nums.map((v, i) => ({
                tenantId,
                photoKey: uploaded[i],
                embeddingEnc: this.crypto.encrypt(JSON.stringify(v)),
                quality: qualities[i],
              })),
            },
          },
        });
        await this.timeline.add(tx, tenantId, memberId, actor, {
          kind: 'FACE_ENROLLED',
          title: previous ? 'Dados faciais atualizados' : 'Dados faciais cadastrados',
          description: `${nums.length} fotos de referência`,
        });
        await this.audit.record(
          {
            tenantId,
            actor,
            module: MODULE,
            entityType: 'MemberFaceProfile',
            entityId: profile.id,
            action: previous ? 'UPDATE' : 'CREATE',
            meta: { memberId, samples: nums.length, model: `${dto.modelName}@${dto.modelVersion}` },
          },
          tx,
        );
      });
      this.invalidate(tenantId);
      // Fotos do cadastro anterior: apagar é obrigação, falha vai para o log.
      for (const s of previous?.samples ?? []) {
        await this.storage.deletePrivateObject(s.photoKey).catch((e) => this.logger.error(`Foto facial antiga não removida: ${s.photoKey} (${String(e)})`));
      }
      return this.status(tenantId, memberId, true);
    } catch (e) {
      for (const key of uploaded) await this.storage.deletePrivateObject(key).catch(() => undefined);
      throw e;
    }
  }

  async status(tenantId: string, memberId: string, canSeePhotos: boolean) {
    const m = await this.prisma.member.findFirst({ where: { id: memberId, tenantId }, select: { id: true, birthDate: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    const profile = await this.prisma.memberFaceProfile.findUnique({
      where: { memberId },
      include: { samples: { orderBy: { createdAt: 'asc' } } },
    });
    const adult = !!m.birthDate && ageOn(m.birthDate) >= MIN_AGE;
    const base = { adult, hasBirthDate: !!m.birthDate, storageConfigured: this.storage.isConfigured() };
    if (!profile) return { ...base, enrolled: false as const };
    const samples = await Promise.all(
      profile.samples.map(async (s) => ({
        id: s.id,
        createdAt: s.createdAt,
        quality: s.quality,
        url: canSeePhotos && base.storageConfigured ? await this.storage.getSignedUrl(s.photoKey, 300).catch(() => null) : null,
      })),
    );
    return {
      ...base,
      enrolled: true as const,
      enrolledAt: profile.enrolledAt,
      enrolledBy: await this.userName(profile.enrolledById),
      sampleCount: profile.samples.length,
      modelName: profile.modelName,
      modelVersion: profile.modelVersion,
      samples,
    };
  }

  async remove(tenantId: string, actor: Actor, memberId: string) {
    const profile = await this.prisma.memberFaceProfile.findFirst({
      where: { memberId, tenantId },
      include: { samples: { select: { photoKey: true } } },
    });
    if (!profile) throw new NotFoundException('Esta pessoa não tem dados faciais.');
    // Quem apaga dado biométrico precisa saber que apagou: falha de storage interrompe.
    for (const s of profile.samples) await this.storage.deletePrivateObject(s.photoKey);
    await this.prisma.$transaction(async (tx) => {
      await tx.memberFaceProfile.delete({ where: { id: profile.id } });
      await this.timeline.add(tx, tenantId, memberId, actor, { kind: 'FACE_REMOVED', title: 'Dados faciais apagados' });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'MemberFaceProfile',
          entityId: profile.id,
          action: 'DELETE',
          meta: { memberId },
        },
        tx,
      );
    });
    this.invalidate(tenantId);
    return { removed: true };
  }

  // ---------- busca ----------

  private async load(tenantId: string): Promise<CachedProfile[]> {
    const hit = this.cache.get(tenantId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.profiles;
    const rows = await this.prisma.memberFaceProfile.findMany({
      where: { tenantId, consent: { revokedAt: null } },
      select: { memberId: true, embeddingDim: true, embeddingEnc: true },
    });
    const profiles: CachedProfile[] = [];
    for (const r of rows) {
      try {
        profiles.push({ memberId: r.memberId, dim: r.embeddingDim, vec: normalize(JSON.parse(this.crypto.decrypt(r.embeddingEnc)) as number[]) });
      } catch (e) {
        this.logger.error(`Vetor facial ilegível (pessoa ${r.memberId}): ${String(e)}`);
      }
    }
    this.cache.set(tenantId, { at: Date.now(), profiles });
    return profiles;
  }

  /** Compara o vetor com os perfis da igreja e devolve os 3 melhores. Nada é gravado. */
  async identify(tenantId: string, dto: IdentifyFaceDto) {
    const started = Date.now();
    const threshold = dto.threshold ?? Number(process.env.FACE_MATCH_THRESHOLD ?? DEFAULT_THRESHOLD);
    const query = normalize(dto.embedding);
    const only = dto.candidateIds ? new Set(dto.candidateIds) : null;
    const profiles = (await this.load(tenantId)).filter((p) => p.dim === query.length && (!only || only.has(p.memberId)));
    const scored = profiles.map((p) => ({ memberId: p.memberId, score: dot(query, p.vec) })).sort((a, b) => b.score - a.score).slice(0, 5);

    // O cache dura até 60 s; confirma no banco que o perfil e o consentimento ainda valem.
    const alive = scored.length
      ? await this.prisma.memberFaceProfile.findMany({
          where: { tenantId, memberId: { in: scored.map((s) => s.memberId) }, consent: { revokedAt: null } },
          select: { member: { select: { id: true, fullName: true, photoKey: true } } },
        })
      : [];
    const names = new Map(alive.map((a) => [a.member.id, a.member.fullName]));
    const photoKeys = new Map(alive.map((a) => [a.member.id, a.member.photoKey]));
    const top = scored.filter((s) => names.has(s.memberId)).slice(0, 3);
    const candidates = await Promise.all(
      top.map(async (s) => ({
        memberId: s.memberId,
        fullName: names.get(s.memberId) as string,
        score: Math.round(s.score * 10000) / 10000,
        photoUrl: await this.members.photoUrl(photoKeys.get(s.memberId)),
      })),
    );
    return {
      threshold,
      matched: candidates.length > 0 && candidates[0].score >= threshold,
      candidates,
      profilesCompared: profiles.length,
      tookMs: Date.now() - started,
    };
  }

  /** Grava `FACE_MATCHED` na linha do tempo e na auditoria; sem imagem nem vetor. */
  async recordUse(tenantId: string, actor: Actor, dto: RecordFaceUseDto) {
    const m = await this.prisma.member.findFirst({ where: { id: dto.memberId, tenantId }, select: { id: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    await this.prisma.$transaction((tx) =>
      recordFaceUse(tx, this.audit, {
        tenantId,
        memberId: dto.memberId,
        actor,
        context: dto.context,
        contextId: dto.contextId,
        contextLabel: dto.contextLabel,
        score: dto.score,
        confirmed: dto.confirmed,
      }),
    );
    return { recorded: true };
  }
}
