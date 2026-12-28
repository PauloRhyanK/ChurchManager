import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { MediaAlbumPhoto, MediaAlbumRecognition, MediaRecognitionStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService, type AuditActor } from '../../../audit/audit.service';
import { addDays } from '../../../ledger/core/ledger-dates';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { ALBUM_NOT_FOUND, lockAlbum, lockAlbumRow } from '../album-lock';
import { AlbumNoticesService } from '../album-notices.service';
import { photoViewWhere } from '../album-rules';
import { PhotoSettingsService } from '../photo-settings.service';
import { ALBUM_TX } from '../photos.constants';
import { FaceEngineGate } from './engine/face-engine.provider';
import {
  ENGINE_OFF_MESSAGE,
  JOB_INDEX_PHOTO_FACES,
  JOB_MATCH_MEMBER_ALBUM,
  MATCH_MIN_SIMILARITY,
  MAX_FACES_PER_PHOTO,
  RECOGNITION_STALL_MS,
  SYSTEM_CURATOR_NAME,
} from './face-constants';
import { findSearchable } from './face-eligibility';
import { FacePurgeService } from './face-purge.service';
import { classifyPhotoFaces, planMemberMatches, type FaceClaim } from './face-rules';

const RUNNING: MediaRecognitionStatus[] = ['INDEXING', 'MATCHING'];
const LINKED = ['PENDING', 'CONFIRMED'] as const;

export type RecognitionSummary = { status: MediaRecognitionStatus; people: number; pending: number };

export interface RecognitionDto {
  status: MediaRecognitionStatus;
  engine: string;
  photos: { total: number; indexed: number; failed: number };
  faces: { indexed: number; minorsSkipped: number };
  members: { total: number; searched: number };
  /** Pessoas com ligação confirmada ou a conferir. */
  people: number;
  /** Ligações a conferir. */
  pending: number;
  autoExcluded: number;
  engineCalls: number;
  startedAt: string;
  finishedAt: string | null;
  indexExpiresAt: string;
  purgedAt: string | null;
  purgeReason: string | null;
}

/**
 * O reconhecimento de um álbum: lê as fotos da oferta, procura quem autorizou e avisa no fim. Motor
 * e storage ficam sempre fora de transação; o que é gravado entra com o álbum trancado, como na
 * curadoria e no encerramento.
 */
@Injectable()
export class AlbumRecognitionService {
  private readonly logger = new Logger(AlbumRecognitionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gate: FaceEngineGate,
    private readonly jobs: MediaJobsService,
    private readonly storage: PrivateStorageService,
    private readonly settings: PhotoSettingsService,
    private readonly notices: AlbumNoticesService,
    private readonly purge: FacePurgeService,
    private readonly audit: AuditService,
  ) {}

  // ---------- começo e andamento ----------

  /** Depois de concluir a curadoria. Não rejeita: a curadoria já está gravada. */
  async startForAlbum(tenantId: string, albumId: string, actor: AuditActor | null): Promise<void> {
    try {
      await this.startRound(tenantId, albumId, actor, false);
    } catch (err) {
      this.logger.error(`Reconhecimento do álbum ${albumId} não começou: ${(err as Error).message}`);
    }
  }

  async retry(tenantId: string, actor: AuditActor, albumId: string): Promise<RecognitionDto> {
    await this.assertAlbum(tenantId, albumId);
    if (!(await this.startRound(tenantId, albumId, actor, true))) {
      throw new ConflictException(
        this.gate.enabled ? 'O reconhecimento deste álbum não pode começar agora. Atualize a página.' : ENGINE_OFF_MESSAGE,
      );
    }
    return (await this.status(tenantId, albumId))!;
  }

  /** Com `tx`, vale junto com a transição que quem chama vai gravar. */
  async assertNotRunning(tenantId: string, albumId: string, tx: Prisma.TransactionClient = this.prisma): Promise<void> {
    const running = await tx.mediaAlbumRecognition.count({ where: { tenantId, albumId, status: { in: RUNNING } } });
    if (running > 0) throw new ConflictException('O reconhecimento está em andamento. Aguarde para reabrir a curadoria.');
  }

  /** `false` = nada a fazer agora: motor desligado, álbum em outra situação, rodando, vencido ou apagado. */
  private async startRound(tenantId: string, albumId: string, actor: AuditActor | null, isRetry: boolean): Promise<boolean> {
    if (!this.gate.enabled) return false;
    const { offerDays } = await this.settings.get(tenantId);
    const collectionId = this.gate.collectionId(albumId);
    const rec = await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      if (album.status !== 'READY' && !(isRetry && album.status === 'PUBLISHED')) return null;
      const now = new Date();
      const old = await tx.mediaAlbumRecognition.findFirst({ where: { tenantId, albumId } });
      if (old && !(this.isUsable(old, now) && !RUNNING.includes(old.status))) return null;
      const row = old
        ? await tx.mediaAlbumRecognition.update({ where: { id: old.id }, data: { status: 'INDEXING', finishedAt: null, error: null } })
        : // A linha nasce antes da coleção: assim a rotina de órfãs nunca apaga uma recém-criada.
          await tx.mediaAlbumRecognition.create({
            data: { tenantId, albumId, engine: this.gate.name, collectionId, startedAt: now, indexExpiresAt: addDays(now, offerDays) },
          });
      if (!old || isRetry) {
        await this.audit.record(
          { tenantId, actor, module: 'media', entityType: 'MediaAlbumRecognition', entityId: albumId, action: old ? 'RETRY' : 'START' },
          tx,
        );
      }
      return row;
    }, ALBUM_TX);
    if (!rec) return false;

    try {
      await this.gate.require().createCollection(collectionId);
    } catch (err) {
      this.logger.error(`Índice do álbum ${albumId} não foi criado: ${(err as Error).message}`);
      await this.fail(rec.id, 'Não foi possível criar o índice no motor.');
      return true;
    }
    await this.enqueuePhotos(rec);
    await this.advance(rec.id);
    return true;
  }

  private async enqueuePhotos(rec: MediaAlbumRecognition): Promise<void> {
    const { tenantId, albumId } = rec;
    await this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, albumId);
      const offered = photoViewWhere(albumId, 'offered');
      const photos = await tx.mediaAlbumPhoto.findMany({
        where: {
          tenantId,
          albumId,
          facesIndexedAt: null,
          OR: [
            { ...offered, asset: { status: 'ACTIVE', webKey: { not: null } } },
            // Saiu da oferta sozinha, mas os rostos ainda não saíram do motor.
            { autoExcluded: true, faces: { some: {} } },
          ],
        },
        select: { id: true },
      });
      const { count } = await tx.mediaAlbumRecognition.updateMany({
        where: { id: rec.id, status: 'INDEXING' },
        data: { photosTotal: rec.photosIndexed + photos.length, photosFailed: 0 },
      });
      if (count === 0) return;
      await this.jobs.enqueueMany(
        photos.map((p) => ({ tenantId, type: JOB_INDEX_PHOTO_FACES, payload: { albumId, albumPhotoId: p.id } })),
        tx,
      );
    }, ALBUM_TX);
  }

  /** Muda de fase quando a atual terminou. A troca é condicionada à fase lida: só um dos jobs a faz. */
  async advance(recognitionId: string): Promise<void> {
    const rec = await this.prisma.mediaAlbumRecognition.findUnique({ where: { id: recognitionId } });
    if (!rec) return;
    if (rec.status === 'INDEXING' && rec.photosIndexed + rec.photosFailed >= rec.photosTotal) {
      if (rec.photosIndexed === 0) {
        if (rec.photosTotal > 0) await this.fail(rec.id, 'Nenhuma foto pôde ser lida.');
        else await this.finish(rec, 'INDEXING');
        return;
      }
      if (await this.startMatching(rec)) await this.advance(rec.id);
      return;
    }
    if (rec.status === 'MATCHING' && rec.membersSearched >= rec.membersTotal) {
      if (await this.finish(rec, 'MATCHING')) await this.notify(rec);
    }
  }

  private startMatching(rec: MediaAlbumRecognition): Promise<boolean> {
    const { tenantId, albumId } = rec;
    return this.prisma.$transaction(async (tx) => {
      const people = await findSearchable(tx, tenantId);
      const { count } = await tx.mediaAlbumRecognition.updateMany({
        where: { id: rec.id, status: 'INDEXING' },
        data: { status: 'MATCHING', membersTotal: people.length, membersSearched: 0 },
      });
      if (count !== 1) return false;
      await this.jobs.enqueueMany(
        people.map((e) => ({ tenantId, type: JOB_MATCH_MEMBER_ALBUM, payload: { albumId, memberId: e.memberId, counted: true } })),
        tx,
      );
      return true;
    }, ALBUM_TX);
  }

  private async finish(rec: MediaAlbumRecognition, from: MediaRecognitionStatus): Promise<boolean> {
    const { count } = await this.prisma.mediaAlbumRecognition.updateMany({
      where: { id: rec.id, status: from },
      data: { status: 'DONE', finishedAt: new Date() },
    });
    return count === 1;
  }

  private async fail(recognitionId: string, error: string): Promise<void> {
    await this.prisma.mediaAlbumRecognition.updateMany({
      where: { id: recognitionId, status: { in: RUNNING } },
      data: { status: 'FAILED', finishedAt: new Date(), error },
    });
  }

  private async notify(rec: MediaAlbumRecognition): Promise<void> {
    const album = await this.prisma.mediaAlbum.findFirst({ where: { id: rec.albumId, tenantId: rec.tenantId } });
    const summary = (await this.summaries(rec.tenantId, [rec.albumId])).get(rec.albumId);
    if (album && summary) await this.notices.recognitionDone(album, summary);
  }

  /**
   * Rodada sem job na fila há tempo demais (processo morto na última tentativa): sem isto o álbum
   * ficaria "Reconhecendo" para sempre e a curadoria não reabriria.
   */
  async failStalled(now = new Date()): Promise<number> {
    const rows = await this.prisma.mediaAlbumRecognition.findMany({
      where: { status: { in: RUNNING }, updatedAt: { lt: new Date(now.getTime() - RECOGNITION_STALL_MS) } },
      select: { id: true, tenantId: true, albumId: true },
    });
    let failed = 0;
    for (const { id, tenantId, albumId } of rows) {
      const left = await this.prisma.mediaJob.count({
        where: {
          tenantId,
          type: { in: [JOB_INDEX_PHOTO_FACES, JOB_MATCH_MEMBER_ALBUM] },
          status: { in: ['QUEUED', 'RUNNING'] },
          payload: { path: ['albumId'], equals: albumId },
        },
      });
      if (left > 0) continue;
      await this.fail(id, 'O reconhecimento parou no meio.');
      failed += 1;
    }
    return failed;
  }

  // ---------- uma foto ----------

  /** `last`: última tentativa do worker; a falha conta para a rodada terminar. */
  async indexPhoto(tenantId: string, albumId: string, photoId: string, last: boolean): Promise<void> {
    const rec = await this.liveRecognition(tenantId, albumId);
    if (!rec) return;
    try {
      await this.readFaces(rec, photoId);
    } catch (err) {
      if (last) await this.count(rec.id, { photosFailed: { increment: 1 } });
      throw err;
    }
  }

  private async readFaces(rec: LiveRecognition, photoId: string): Promise<void> {
    const photo = await this.findPhoto(rec, photoId);
    // Já lida, ou já tirada da oferta por inteiro: uma tentativa anterior contou.
    if (photo?.facesIndexedAt || (photo?.autoExcluded && photo.faces.length === 0)) return this.advance(rec.id);
    // Com rostos gravados e sem `facesIndexedAt`, a tentativa anterior parou depois do motor: continua dali.
    if (!photo || photo.faces.length === 0) {
      const saved = photo && isOffered(photo) && (await this.readPhoto(rec, photo));
      if (!saved) return this.count(rec.id, { photosTotal: { decrement: 1 } });
    }
    await this.dropMinors(rec, photoId);
  }

  /** `false` = a foto saiu da oferta (ou o índice foi apagado) enquanto o motor lia: nada fica. */
  private async readPhoto(rec: LiveRecognition, photo: PhotoToRead): Promise<boolean> {
    const { tenantId, albumId } = rec;
    const image = await this.readPhotoForEngine(photo);
    const found = await this.engineOf(rec).indexImage(rec.collectionId, image, photo.id, MAX_FACES_PER_PHOTO);
    await this.count(rec.id, { engineCalls: { increment: 1 } }, false);
    const { autoExclude, minors } = classifyPhotoFaces(found, { minorOverride: photo.minorOverride });
    return this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, albumId);
      if (!(await this.isLive(tx, rec.id))) return false;
      const now = await tx.mediaAlbumPhoto.findFirst({ where: { id: photo.id, tenantId, albumId }, include: PHOTO_TO_READ });
      if (!now || !isOffered(now)) {
        await this.purge.enqueueUnindex(tenantId, albumId, found.flatMap((f) => (f.faceId ? [f.faceId] : [])), tx);
        return false;
      }
      await tx.mediaFace.createMany({
        data: found.map((f) => ({
          tenantId,
          albumId,
          albumPhotoId: photo.id,
          engineFaceId: f.faceId ?? null,
          boxLeft: f.box.left,
          boxTop: f.box.top,
          boxWidth: f.box.width,
          boxHeight: f.box.height,
          confidence: f.confidence,
          minor: minors.includes(f),
        })),
      });
      if (autoExclude) {
        await tx.mediaAlbumPhoto.update({
          where: { id: photo.id },
          data: {
            excluded: true,
            excludeReason: 'MINOR',
            autoExcluded: true,
            curatedById: null,
            curatedByName: SYSTEM_CURATOR_NAME,
            curatedAt: new Date(),
          },
        });
      }
      return true;
    }, ALBUM_TX);
  }

  /** Só aqui se escolhe que versão da foto vai ao motor (a prova pode trocar). */
  private async readPhotoForEngine(photo: PhotoToRead): Promise<Buffer> {
    const image = photo.asset.webKey && (await this.storage.getPrivateObject(photo.asset.webKey));
    if (!image) throw new Error(`A foto ${photo.id} não tem versão web para ler.`);
    return image;
  }

  /** Tira do motor os menores (ou todos, na foto que saiu da oferta sozinha) e conclui a foto. */
  private async dropMinors(rec: LiveRecognition, photoId: string): Promise<void> {
    const photo = await this.findPhoto(rec, photoId);
    if (!photo) return this.count(rec.id, { photosTotal: { decrement: 1 } });
    const drop = photo.faces.filter((f) => photo.autoExcluded || f.minor);
    const engineIds = drop.flatMap((f) => (f.engineFaceId ? [f.engineFaceId] : []));
    if (engineIds.length > 0) await this.engineOf(rec).deleteFaces(rec.collectionId, engineIds);
    const done = await this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, rec.albumId);
      if (!(await this.isLive(tx, rec.id))) return false;
      const where = { tenantId: rec.tenantId, albumPhotoId: photoId };
      if (photo.autoExcluded) await tx.mediaFace.deleteMany({ where });
      else {
        await tx.mediaFace.updateMany({ where: { ...where, minor: true }, data: { engineFaceId: null } });
        await tx.mediaAlbumPhoto.update({ where: { id: photoId }, data: { facesIndexedAt: new Date() } });
      }
      return true;
    }, ALBUM_TX);
    if (!done) return;
    const minors = photo.faces.filter((f) => f.minor).length;
    await this.count(rec.id, {
      photosIndexed: { increment: 1 },
      minorsSkipped: { increment: minors },
      facesIndexed: { increment: photo.faces.filter((f) => f.engineFaceId && !drop.includes(f)).length },
    });
  }

  private findPhoto(rec: LiveRecognition, photoId: string) {
    return this.prisma.mediaAlbumPhoto.findFirst({
      where: { id: photoId, albumId: rec.albumId, tenantId: rec.tenantId },
      include: PHOTO_TO_READ,
    });
  }

  // ---------- uma pessoa ----------

  async matchMember(tenantId: string, albumId: string, memberId: string, opts: { counted: boolean; last: boolean }): Promise<void> {
    const rec = await this.liveRecognition(tenantId, albumId);
    if (!rec) return;
    const done = () => (opts.counted ? this.count(rec.id, { membersSearched: { increment: 1 } }) : undefined);
    try {
      await this.findInAlbum(rec, memberId);
    } catch (err) {
      if (opts.last) await done();
      throw err;
    }
    await done();
  }

  private async findInAlbum(rec: LiveRecognition, memberId: string): Promise<void> {
    const { tenantId, albumId } = rec;
    const [person] = await findSearchable(this.prisma, tenantId, memberId);
    if (!person) return;
    const image = await this.storage.getPrivateObject(person.photoKey);
    if (!image) throw new Error(`A foto de referência do cadastro ${person.id} não está no storage.`);
    const hits = await this.engineOf(rec).searchByImage(rec.collectionId, image, MATCH_MIN_SIMILARITY);
    await this.count(rec.id, { engineCalls: { increment: 1 } }, false);
    if (hits.length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      if (album.status === 'CLOSED' || !(await this.isLive(tx, rec.id))) return;
      // Revogar apaga esta linha: ou já apagou, e a pessoa não aparece, ou espera e apaga o que gravarmos.
      await tx.$executeRaw`SELECT 1 FROM media_face_enrollments WHERE id = ${person.id}::uuid FOR UPDATE`;
      if ((await findSearchable(tx, tenantId, memberId)).length === 0) return;

      const similarity = new Map(hits.map((h) => [h.faceId, h.similarity]));
      const faces = await tx.mediaFace.findMany({
        where: {
          tenantId,
          albumId,
          engineFaceId: { in: [...similarity.keys()] },
          minor: false,
          albumPhoto: photoViewWhere(albumId, 'offered'),
        },
        select: { id: true, albumPhotoId: true, engineFaceId: true },
      });
      const others = await tx.mediaPersonMatch.findMany({
        where: { tenantId, faceId: { in: faces.map((f) => f.id) }, memberId: { not: memberId }, status: { in: [...LINKED] } },
        select: { id: true, faceId: true, source: true, status: true, decidedAt: true },
      });
      const claims = new Map<string, FaceClaim[]>();
      for (const o of others) {
        const auto = o.source === 'ENGINE' && o.status === 'CONFIRMED' && !o.decidedAt;
        claims.set(o.faceId!, [...(claims.get(o.faceId!) ?? []), { id: o.id, auto }]);
      }
      const mine = await tx.mediaPersonMatch.findMany({ where: { tenantId, albumId, memberId }, select: { albumPhotoId: true } });
      const plan = planMemberMatches({
        hits: faces.map((f) => ({ faceId: f.id, albumPhotoId: f.albumPhotoId, similarity: similarity.get(f.engineFaceId!)! })),
        existingPhotoIds: new Set(mine.map((m) => m.albumPhotoId)),
        claims,
      });
      await tx.mediaPersonMatch.createMany({
        data: plan.create.map((m) => ({ ...m, tenantId, albumId, memberId, source: 'ENGINE' as const })),
      });
      await tx.mediaPersonMatch.updateMany({ where: { id: { in: plan.demote }, status: 'CONFIRMED', decidedAt: null }, data: { status: 'PENDING' } });
    }, ALBUM_TX);
  }

  /** Cadastro novo ou foto trocada: uma busca em cada álbum com índice vivo. */
  async searchMember(tenantId: string, memberId: string, tx?: Prisma.TransactionClient): Promise<{ queued: number }> {
    const rows = await (tx ?? this.prisma).mediaAlbumRecognition.findMany({
      // Em `INDEXING` a própria rodada já vai incluir a pessoa.
      where: { tenantId, collectionId: { not: null }, status: { in: ['MATCHING', 'DONE'] } },
      select: { albumId: true },
    });
    await this.jobs.enqueueMany(
      rows.map(({ albumId }) => ({ tenantId, type: JOB_MATCH_MEMBER_ALBUM, payload: { albumId, memberId, counted: false } })),
      tx,
    );
    return { queued: rows.length };
  }

  // ---------- leitura ----------

  async status(tenantId: string, albumId: string): Promise<RecognitionDto | null> {
    await this.assertAlbum(tenantId, albumId);
    const rec = await this.prisma.mediaAlbumRecognition.findFirst({ where: { tenantId, albumId } });
    if (!rec) return null;
    const summary = (await this.summaries(tenantId, [albumId])).get(albumId)!;
    return {
      status: rec.status,
      engine: rec.engine,
      photos: { total: rec.photosTotal, indexed: rec.photosIndexed, failed: rec.photosFailed },
      faces: { indexed: rec.facesIndexed, minorsSkipped: rec.minorsSkipped },
      members: { total: rec.membersTotal, searched: rec.membersSearched },
      people: summary.people,
      pending: summary.pending,
      autoExcluded: await this.prisma.mediaAlbumPhoto.count({ where: { tenantId, albumId, autoExcluded: true } }),
      engineCalls: rec.engineCalls,
      startedAt: rec.startedAt.toISOString(),
      finishedAt: rec.finishedAt?.toISOString() ?? null,
      indexExpiresAt: rec.indexExpiresAt.toISOString(),
      purgedAt: rec.purgedAt?.toISOString() ?? null,
      purgeReason: rec.purgeReason,
    };
  }

  /** Só os álbuns que têm reconhecimento. */
  async summaries(tenantId: string, albumIds: string[]): Promise<Map<string, RecognitionSummary>> {
    const recs = await this.prisma.mediaAlbumRecognition.findMany({
      where: { tenantId, albumId: { in: albumIds } },
      select: { albumId: true, status: true },
    });
    if (recs.length === 0) return new Map();
    const where = { tenantId, albumId: { in: recs.map((r) => r.albumId) } };
    const [people, pending] = await Promise.all([
      this.prisma.mediaPersonMatch.groupBy({ by: ['albumId', 'memberId'], where: { ...where, status: { in: [...LINKED] } } }),
      this.prisma.mediaPersonMatch.groupBy({ by: ['albumId'], where: { ...where, status: 'PENDING' }, _count: { _all: true } }),
    ]);
    return new Map(
      recs.map((r) => [
        r.albumId,
        {
          status: r.status,
          people: people.filter((p) => p.albumId === r.albumId).length,
          pending: pending.find((p) => p.albumId === r.albumId)?._count._all ?? 0,
        },
      ]),
    );
  }

  async purgeNow(tenantId: string, actor: AuditActor, albumId: string): Promise<RecognitionDto> {
    const current = await this.status(tenantId, albumId);
    if (!current || current.status === 'PURGED') throw new ConflictException('Este álbum não tem índice para apagar.');
    await this.purge.purgeAlbum(tenantId, albumId, 'MANUAL', actor);
    return (await this.status(tenantId, albumId))!;
  }

  // ---------- apoio ----------

  private async assertAlbum(tenantId: string, albumId: string): Promise<void> {
    if ((await this.prisma.mediaAlbum.count({ where: { id: albumId, tenantId } })) === 0) throw new NotFoundException(ALBUM_NOT_FOUND);
  }

  private isUsable(rec: MediaAlbumRecognition, now: Date): boolean {
    return !!rec.collectionId && rec.status !== 'PURGED' && rec.engine === this.gate.name && rec.indexExpiresAt > now;
  }

  private async liveRecognition(tenantId: string, albumId: string): Promise<LiveRecognition | null> {
    const rec = await this.prisma.mediaAlbumRecognition.findFirst({ where: { tenantId, albumId, status: { not: 'PURGED' } } });
    return rec?.collectionId ? { id: rec.id, tenantId, albumId, engine: rec.engine, collectionId: rec.collectionId } : null;
  }

  private async isLive(tx: Prisma.TransactionClient, recognitionId: string): Promise<boolean> {
    return (await tx.mediaAlbumRecognition.count({ where: { id: recognitionId, status: { not: 'PURGED' }, collectionId: { not: null } } })) > 0;
  }

  private engineOf(rec: LiveRecognition) {
    if (this.gate.name !== rec.engine) throw new ServiceUnavailableException(ENGINE_OFF_MESSAGE);
    return this.gate.require();
  }

  private async count(recognitionId: string, data: Prisma.MediaAlbumRecognitionUpdateManyMutationInput, thenAdvance = true): Promise<void> {
    await this.prisma.mediaAlbumRecognition.updateMany({ where: { id: recognitionId }, data });
    if (thenAdvance) await this.advance(recognitionId);
  }
}

type LiveRecognition = { id: string; tenantId: string; albumId: string; engine: string; collectionId: string };

const PHOTO_TO_READ = {
  asset: { select: { status: true, webKey: true } },
  faces: { select: { id: true, engineFaceId: true, minor: true } },
} as const satisfies Prisma.MediaAlbumPhotoInclude;
type PhotoToRead = Prisma.MediaAlbumPhotoGetPayload<{ include: typeof PHOTO_TO_READ }>;

const isOffered = (photo: Pick<MediaAlbumPhoto, 'excluded'> & { asset: { status: string } }) =>
  !photo.excluded && photo.asset.status === 'ACTIVE';
