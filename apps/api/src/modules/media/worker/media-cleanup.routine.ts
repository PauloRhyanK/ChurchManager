import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MediaRoutineRegistry } from './media-routine.registry';

const HOUR_MS = 60 * 60 * 1000;
/** Envio parado em `UPLOADING` por mais que isso é descartado. */
const STALE_UPLOAD_MS = 24 * HOUR_MS;
/** Job `DONE` mais velho que isso é apagado. */
const DONE_JOB_TTL_MS = 7 * 24 * HOUR_MS;
const BATCH = 100;

/** Rotina `media-cleanup` (a cada 30 min): envios abandonados e jobs concluídos antigos. */
@Injectable()
export class MediaCleanupRoutine implements OnModuleInit {
  private readonly logger = new Logger(MediaCleanupRoutine.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly routines: MediaRoutineRegistry,
  ) {}

  onModuleInit(): void {
    this.routines.register('media-cleanup', 30, () => this.run());
  }

  async run(now: Date = new Date()): Promise<void> {
    // Sem bucket não há objeto para apagar, e apagar só o registro deixaria lixo no storage.
    if (this.storage.isConfigured()) await this.dropStaleUploads(now);
    await this.prisma.mediaJob.deleteMany({
      where: { status: 'DONE', finishedAt: { lt: new Date(now.getTime() - DONE_JOB_TTL_MS) } },
    });
  }

  /** Storage fora de transação: cada arquivo é limpo no storage e só depois o registro some. */
  private async dropStaleUploads(now: Date): Promise<void> {
    const stale = await this.prisma.mediaAsset.findMany({
      where: { status: 'UPLOADING', createdAt: { lt: new Date(now.getTime() - STALE_UPLOAD_MS) } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
      select: { id: true, storageKey: true, thumbKey: true, multipartUploadId: true },
    });
    for (const asset of stale) {
      try {
        if (asset.multipartUploadId) await this.storage.abortMultipartUpload(asset.storageKey, asset.multipartUploadId);
        await this.storage.deletePrivateObject(asset.storageKey);
        if (asset.thumbKey) await this.storage.deletePrivateObject(asset.thumbKey);
        await this.prisma.mediaAsset.deleteMany({ where: { id: asset.id, status: 'UPLOADING' } });
      } catch (err) {
        this.logger.warn(`Envio abandonado ${asset.id} fica para a próxima rodada: ${(err as Error).message}`);
      }
    }
  }
}
