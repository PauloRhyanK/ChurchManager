import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { REQUEST_LIMITS } from './request-rules';

const HOUR_MS = 60 * 60 * 1000;
/** Arquivos por rodada. */
const BATCH = 200;

/**
 * Rotina `requests-orphan-attachments` (a cada 30 min): apaga o anexo do formulário público que
 * não entrou em nenhum pedido em 24 horas. O `formToken` vale 2 horas, então depois disso nenhum
 * envio ainda pode ligá-lo a um pedido. Storage fora de transação: primeiro os objetos, depois a
 * linha; erro num arquivo vai para o log e ele fica para a próxima rodada.
 */
@Injectable()
export class RequestAttachmentsCleanup implements OnModuleInit {
  private readonly logger = new Logger(RequestAttachmentsCleanup.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly routines: MediaRoutineRegistry,
  ) {}

  onModuleInit(): void {
    this.routines.register('requests-orphan-attachments', 30, async () => {
      await this.run();
    });
  }

  /** Quantos arquivos foram apagados nesta rodada. */
  async run(now: Date = new Date()): Promise<number> {
    // Sem bucket não há objeto para apagar, e apagar só a linha deixaria lixo no storage.
    if (!this.storage.isConfigured()) return 0;
    const orphans = await this.prisma.mediaAsset.findMany({
      where: {
        source: 'REQUEST',
        inLibrary: false,
        createdAt: { lt: new Date(now.getTime() - REQUEST_LIMITS.orphanAttachmentHours * HOUR_MS) },
        requestAttachments: { none: {} },
        // Arquivo usado numa demanda ou numa entrega não é anexo solto; a entrega ainda travaria o
        // `delete` (`MediaDeliverableFile.asset` é `Restrict`). Jobs e tags saem em cascata.
        taskAssets: { none: {} },
        deliverableFiles: { none: {} },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
      select: { id: true, tenantId: true, storageKey: true, thumbKey: true, webKey: true, watermarkKey: true },
    });
    let removed = 0;
    for (const asset of orphans) {
      try {
        for (const key of [asset.storageKey, asset.thumbKey, asset.webKey, asset.watermarkKey]) {
          if (key) await this.storage.deletePrivateObject(key);
        }
        const { count } = await this.prisma.mediaAsset.deleteMany({ where: { id: asset.id, tenantId: asset.tenantId } });
        removed += count;
      } catch (err) {
        this.logger.warn(`Anexo solto ${asset.id} fica para a próxima rodada: ${(err as Error).message}`);
      }
    }
    return removed;
  }
}
