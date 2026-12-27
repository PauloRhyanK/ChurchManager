import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService } from '../../storage/private-storage.service';

/**
 * Apaga de vez arquivos de versão que nunca entraram no acervo. O do acervo (`LibraryDeleteService`) recusa
 * arquivo de origem `TASK` de propósito.
 */
@Injectable()
export class AssetEraser {
  private readonly logger = new Logger(AssetEraser.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
  ) {}

  /** Objetos primeiro, fora de transação; depois o registro. O que falhar fica para a limpeza de 90 dias. */
  async erase(tenantId: string, assetIds: string[]): Promise<number> {
    const where = { tenantId, source: 'TASK' as const, inLibrary: false };
    const rows = await this.prisma.mediaAsset.findMany({
      where: { ...where, id: { in: assetIds } },
      select: { id: true, storageKey: true, thumbKey: true, webKey: true, watermarkKey: true },
    });
    let erased = 0;
    for (const row of rows) {
      try {
        for (const key of [row.storageKey, row.thumbKey, row.webKey, row.watermarkKey]) {
          if (key) await this.storage.deletePrivateObject(key);
        }
        erased += (await this.prisma.mediaAsset.deleteMany({ where: { ...where, id: row.id } })).count;
      } catch (error) {
        this.logger.warn(`Arquivo ${row.id} fica para a próxima limpeza: ${(error as Error).message}`);
      }
    }
    return erased;
  }
}
