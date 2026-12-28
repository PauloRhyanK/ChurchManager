import { ConflictException, Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import type { MediaAlbumRecognition, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService, type AuditActor } from '../../../audit/audit.service';
import { MembersConsentsService } from '../../../members/members-consents.service';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { lockAlbumRow } from '../album-lock';
import { ALBUM_TX } from '../photos.constants';
import { MediaPhotoPackagesService } from '../offer/media-photo-packages.service';
import { FaceEngineGate } from './engine/face-engine.provider';
import { ENGINE_OFF_MESSAGE, JOB_PURGE_ALBUM_FACES, JOB_UNINDEX_PHOTOS } from './face-constants';
import { findEnrollments, withLiveConsent } from './face-eligibility';
import { isAdult } from './face-rules';

export type PurgeReason = 'EXPIRED' | 'CLOSED' | 'MANUAL';
const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tudo o que apaga rosto: revogação, prazo, encerramento e pedido da coordenação. */
@Injectable()
export class FacePurgeService implements OnModuleInit {
  private readonly logger = new Logger(FacePurgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly gate: FaceEngineGate,
    private readonly jobs: MediaJobsService,
    private readonly audit: AuditService,
    private readonly consents: MembersConsentsService,
    private readonly packages: MediaPhotoPackagesService,
  ) {}

  onModuleInit(): void {
    this.consents.registerRevokeHandler('PHOTO_SEARCH', async ({ tenantId, memberId, actor }) => {
      await this.purgeMember(tenantId, memberId, actor);
    });
  }

  /**
   * Apaga a foto de referência, o cadastro e o que o motor ligou à pessoa. O storage vem primeiro:
   * se ele falhar, nada some do banco. Não chama o motor: no índice dos álbuns ela é um rosto sem nome.
   */
  async purgeMember(tenantId: string, memberId: string, actor: AuditActor | null): Promise<{ enrollment: boolean; matches: number }> {
    const enrollment = await this.prisma.mediaFaceEnrollment.findFirst({ where: { tenantId, memberId } });
    if (enrollment) await this.storage.deletePrivateObject(enrollment.photoKey);
    const out = await this.prisma.$transaction(async (tx) => {
      if (enrollment) {
        // Antes das ligações: a busca em curso tranca esta linha, então o que ela gravou já aparece abaixo.
        const { count } = await tx.mediaFaceEnrollment.deleteMany({ where: { id: enrollment.id, photoKey: enrollment.photoKey } });
        const left = count === 0 && (await tx.mediaFaceEnrollment.count({ where: { id: enrollment.id } })) > 0;
        if (left) throw new ConflictException('A foto da pessoa acabou de ser trocada. Tente de novo.');
      }
      const { count: matches } = await tx.mediaPersonMatch.deleteMany({ where: { tenantId, memberId, source: 'ENGINE' } });
      if (enrollment) {
        await this.audit.record(
          { tenantId, actor, module: 'media', entityType: 'MediaFaceEnrollment', entityId: enrollment.id, action: 'REVOKE', meta: { memberId, matches } },
          tx,
        );
      }
      return { enrollment: !!enrollment, matches };
    }, ALBUM_TX);
    // O conteúdo do pacote oferecido vem das ligações: o que ficou sem foto não é mais oferta.
    await this.packages.pruneEmptyForMember(tenantId, memberId);
    return out;
  }

  /** Apaga o índice do álbum. No encerramento saem também todas as ligações; nos outros, só as a conferir. */
  async purgeAlbum(
    tenantId: string,
    albumId: string,
    reason: PurgeReason,
    actor: AuditActor | null = null,
  ): Promise<{ faces: number; matches: number }> {
    const rec = await this.prisma.mediaAlbumRecognition.findFirst({ where: { tenantId, albumId } });
    const reachable = !rec?.collectionId || this.reaches(rec);
    if (!reachable && reason !== 'CLOSED') throw new ServiceUnavailableException(ENGINE_OFF_MESSAGE);
    if (!reachable) this.logger.error(`Álbum ${albumId} encerrado com o motor "${rec!.engine}" fora do alcance: o índice dele espera a rotina.`);
    if (rec?.collectionId && reachable) await this.gate.require().deleteCollection(rec.collectionId);

    return this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, albumId);
      const { count: matches } = await tx.mediaPersonMatch.deleteMany({
        where: { tenantId, albumId, ...(reason === 'CLOSED' ? {} : { status: 'PENDING' }) },
      });
      const { count: faces } = await tx.mediaFace.deleteMany({ where: { tenantId, albumId } });
      const now = new Date();
      const { count: closed } = await tx.mediaAlbumRecognition.updateMany({
        where: { tenantId, albumId, status: { not: 'PURGED' } },
        data: reachable
          ? { status: 'PURGED', collectionId: null, purgedAt: now, purgeReason: reason }
          : // A coleção ainda existe: vencida agora, a rotina a apaga quando o motor voltar.
            { status: 'FAILED', indexExpiresAt: now, finishedAt: now, error: ENGINE_OFF_MESSAGE },
      });
      if (closed + matches + faces > 0) {
        await this.audit.record(
          { tenantId, actor, module: 'media', entityType: 'MediaAlbumRecognition', entityId: albumId, action: 'PURGE', meta: { reason, faces, matches } },
          tx,
        );
      }
      return { faces, matches };
    }, ALBUM_TX);
  }

  /** Dentro da transação de quem tira as fotos da oferta. Devolve os ids que ainda estão no motor. */
  async detachPhotos(tx: Prisma.TransactionClient, tenantId: string, albumId: string, photoIds: string[]): Promise<string[]> {
    const where = { tenantId, albumId, albumPhotoId: { in: photoIds } };
    const faces = await tx.mediaFace.findMany({ where, select: { engineFaceId: true } });
    await tx.mediaPersonMatch.deleteMany({ where });
    await tx.mediaFace.deleteMany({ where });
    await tx.mediaAlbumPhoto.updateMany({
      where: { id: { in: photoIds }, albumId, tenantId, facesIndexedAt: { not: null } },
      data: { facesIndexedAt: null },
    });
    return faces.flatMap((f) => (f.engineFaceId ? [f.engineFaceId] : []));
  }

  async enqueueUnindex(tenantId: string, albumId: string, engineFaceIds: string[], tx?: Prisma.TransactionClient): Promise<void> {
    if (engineFaceIds.length === 0) return;
    await this.jobs.enqueue({ tenantId, type: JOB_UNINDEX_PHOTOS, payload: { albumId, engineFaceIds } }, tx);
  }

  /** Sem coleção não há o que tirar: ela já foi apagada inteira. */
  async unindex(tenantId: string, albumId: string, engineFaceIds: string[]): Promise<void> {
    const rec = await this.prisma.mediaAlbumRecognition.findFirst({ where: { tenantId, albumId } });
    if (!rec?.collectionId) return;
    if (!this.reaches(rec)) throw new ServiceUnavailableException(ENGINE_OFF_MESSAGE);
    await this.gate.require().deleteFaces(rec.collectionId, engineFaceIds);
  }

  /**
   * Rostos que já deviam ter saído do motor e cujo job desistiu: menores (e a foto que saiu da oferta
   * sozinha) de rodada terminada, e as retiradas que falharam. Sem isto ficariam até o fim do prazo.
   */
  async resumeRemovals(): Promise<void> {
    if (!this.gate.enabled) return;
    await this.prisma.mediaJob.updateMany({
      where: { type: JOB_UNINDEX_PHOTOS, status: 'FAILED' },
      data: { status: 'QUEUED', attempts: 0, runAfter: new Date(), finishedAt: null },
    });
    const recs = await this.prisma.mediaAlbumRecognition.findMany({
      where: { collectionId: { not: null }, engine: this.gate.name, status: { in: ['DONE', 'FAILED'] } },
      select: { tenantId: true, albumId: true },
    });
    const faces = await this.prisma.mediaFace.findMany({
      where: {
        albumId: { in: recs.map((r) => r.albumId) },
        engineFaceId: { not: null },
        OR: [{ minor: true }, { albumPhoto: { autoExcluded: true } }],
      },
      select: { id: true, albumId: true, engineFaceId: true },
    });
    for (const { tenantId, albumId } of recs) {
      const mine = faces.filter((f) => f.albumId === albumId);
      if (mine.length === 0) continue;
      try {
        await this.unindex(tenantId, albumId, mine.map((f) => f.engineFaceId!));
        await this.prisma.mediaFace.updateMany({ where: { id: { in: mine.map((f) => f.id) } }, data: { engineFaceId: null } });
      } catch (err) {
        this.logger.error(`Rostos do álbum ${albumId} ainda não saíram do motor: ${(err as Error).message}`);
      }
    }
  }

  async enqueueExpired(now = new Date()): Promise<number> {
    if (!this.gate.enabled) return 0;
    const rows = await this.prisma.mediaAlbumRecognition.findMany({
      where: { collectionId: { not: null }, engine: this.gate.name, indexExpiresAt: { lte: now } },
      select: { tenantId: true, albumId: true },
    });
    await this.jobs.enqueueMany(
      rows.map(({ tenantId, albumId }) => ({ tenantId, type: JOB_PURGE_ALBUM_FACES, payload: { albumId, reason: 'EXPIRED' } })),
    );
    return rows.length;
  }

  /**
   * Coleção sem reconhecimento no banco. Só as deste prefixo exato (`<prefixo>-<uuid>`): `cm` não
   * pode apagar as de `cm-qa` na mesma conta.
   */
  async deleteOrphanCollections(): Promise<string[]> {
    if (!this.gate.enabled) return [];
    const engine = this.gate.require();
    const own = new RegExp(`^${escapeRegExp(this.gate.prefix)}-${UUID}$`);
    const ids = (await engine.listCollections(`${this.gate.prefix}-`)).filter((id) => own.test(id));
    const known = await this.prisma.mediaAlbumRecognition.findMany({ where: { collectionId: { in: ids } }, select: { collectionId: true } });
    const live = new Set(known.map((r) => r.collectionId));
    const orphans = ids.filter((id) => !live.has(id));
    for (const id of orphans) {
      await engine.deleteCollection(id);
      this.logger.warn(`Coleção de rostos sem álbum apagada: ${id}`);
    }
    return orphans;
  }

  /**
   * Rede de segurança: cadastro cujo consentimento caiu enquanto ele nascia, ou cuja ficha passou a
   * dizer que a pessoa é menor. Devolve quantos apagou.
   */
  async purgeIneligible(): Promise<number> {
    const rows = await findEnrollments(this.prisma, {});
    const live = await withLiveConsent(this.prisma, rows);
    const out = rows.filter((r) => !live.has(r.id) || (r.member.birthDate && !isAdult(r.member.birthDate)));
    let purged = 0;
    for (const row of out) {
      try {
        await this.purgeMember(row.tenantId, row.memberId, null);
        purged += 1;
      } catch (err) {
        this.logger.error(`Cadastro de rosto ${row.id} não pôde ser apagado: ${(err as Error).message}`);
      }
    }
    return purged;
  }

  /** O índice só pode ser mexido pelo motor que o criou. */
  private reaches(rec: MediaAlbumRecognition): boolean {
    return this.gate.enabled && this.gate.name === rec.engine;
  }
}
