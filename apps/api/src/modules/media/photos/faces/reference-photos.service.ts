import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { FACE_REF_DROP_AFTER_MS, FACE_REF_FOLDER, JOB_DROP_FACE_REF } from './face-constants';

/** Foto já enviada que ainda não pertence a nenhum cadastro. */
export interface StoredReference {
  photoKey: string;
  cleanupJobId: string;
}

/**
 * Foto do rosto no storage. É dado biométrico: a limpeza é gravada no banco ANTES do envio e só sai
 * de lá na mesma transação que grava o cadastro. Se o processo cair no meio, o worker apaga a foto.
 */
@Injectable()
export class ReferencePhotosService {
  private readonly logger = new Logger(ReferencePhotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly jobs: MediaJobsService,
  ) {}

  async store(tenantId: string, body: Buffer): Promise<StoredReference> {
    const photoKey = this.storage.privateKeyFor({ tenantId, folder: FACE_REF_FOLDER, ext: 'jpg' });
    const { id } = await this.jobs.enqueue({
      tenantId,
      type: JOB_DROP_FACE_REF,
      payload: { photoKey },
      runAfter: new Date(Date.now() + FACE_REF_DROP_AFTER_MS),
    });
    await this.storage.putPrivateObject({ tenantId, folder: FACE_REF_FOLDER, key: photoKey, body, contentType: 'image/jpeg', ext: 'jpg' });
    return { photoKey, cleanupJobId: id };
  }

  /** Na transação que grava o cadastro. Se a limpeza já começou, a foto não vale mais. */
  async keep(tx: Prisma.TransactionClient, ref: StoredReference): Promise<void> {
    if (!(await this.jobs.cancel(ref.cleanupJobId, tx))) {
      throw new ConflictException('O envio demorou demais. Envie a foto de novo.');
    }
  }

  /** O cadastro não foi gravado. Se o storage falhar agora, a limpeza continua na fila. */
  async discard(tenantId: string, ref: StoredReference): Promise<void> {
    try {
      await this.dropIfUnused(tenantId, ref.photoKey);
      await this.jobs.cancel(ref.cleanupJobId);
    } catch (err) {
      this.logger.warn(`Foto de referência descartada ainda no storage; a fila apaga: ${(err as Error).message}`);
    }
  }

  /** Foto trocada: o apagamento nasce com a gravação da nova. */
  async dropLater(tx: Prisma.TransactionClient, tenantId: string, photoKey: string): Promise<void> {
    await this.jobs.enqueue({ tenantId, type: JOB_DROP_FACE_REF, payload: { photoKey } }, tx);
  }

  async dropIfUnused(tenantId: string, photoKey: string): Promise<void> {
    if (!photoKey.startsWith(`tenants/${tenantId}/${FACE_REF_FOLDER}/`)) return;
    if ((await this.prisma.mediaFaceEnrollment.count({ where: { photoKey } })) > 0) return;
    await this.storage.deletePrivateObject(photoKey);
  }

  /** Limpeza que esgotou as tentativas volta para a fila até conseguir. */
  async resumeDrops(): Promise<void> {
    await this.prisma.mediaJob.updateMany({
      where: { type: JOB_DROP_FACE_REF, status: 'FAILED' },
      data: { status: 'QUEUED', attempts: 0, runAfter: new Date(), finishedAt: null },
    });
  }
}
