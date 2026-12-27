import { Injectable, Logger } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { renderWatermark } from '../../processing/image-variants';
import { PhotoSettingsService } from '../photo-settings.service';

/**
 * `REWATERMARK`: refaz a prévia de uma foto a partir da versão web, com a configuração de agora.
 * A chave é sempre nova: com a mesma, a URL estável de 1 hora serviria a prévia velha do cache.
 */
@Injectable()
export class RewatermarkProcessor {
  private readonly logger = new Logger(RewatermarkProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly settings: PhotoSettingsService,
  ) {}

  async handle(job: MediaJob): Promise<void> {
    if (!job.assetId) return;
    const { tenantId } = job;
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id: job.assetId, tenantId, status: 'ACTIVE' } });
    if (!asset?.webKey) return;
    const web = await this.storage.getPrivateObject(asset.webKey);
    if (!web) return;
    const { text, opacity, logoKey } = await this.settings.watermarkOptions(tenantId);
    const logo = logoKey ? await this.storage.getPrivateObject(logoKey) : null;
    const body = await renderWatermark(web, { text, opacity, logo });
    const { key } = await this.storage.putPrivateObject({
      tenantId,
      folder: 'media/watermark',
      ext: 'jpg',
      contentType: 'image/jpeg',
      body,
    });
    // Só troca se a foto continua como foi lida; apagada ou reprocessada no meio, a prévia nova sobra.
    const { count } = await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, tenantId, status: 'ACTIVE', webKey: asset.webKey, watermarkKey: asset.watermarkKey },
      data: { watermarkKey: key },
    });
    const leftover = count === 1 ? asset.watermarkKey : key;
    if (!leftover) return;
    try {
      await this.storage.deletePrivateObject(leftover);
    } catch (err) {
      this.logger.warn(`Prévia ${leftover} não foi apagada: ${(err as Error).message}`);
    }
  }
}
