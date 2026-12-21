import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { MediaAsset, MediaJob } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService, privateKeyBelongsToTenant } from '../../storage/private-storage.service';
import {
  MEDIA_SNIFF_BYTES,
  MEDIA_WRONG_TYPE_MESSAGE,
  findMediaFileType,
  matchesMediaFileType,
} from '../upload/media-file-types';
import { MEDIA_JOB_PROCESS_ASSET } from '../upload/media-upload.types';
import { MediaJobRegistry } from '../worker/media-job.registry';
import { MediaWatermarkRegistry } from '../worker/media-watermark.registry';
import {
  MediaImageTooLargeError,
  configureSharp,
  makeThumb,
  makeWeb,
  readImageInfo,
  renderWatermark,
} from './image-variants';

export const MEDIA_TOO_MANY_PIXELS_MESSAGE = 'Imagem grande demais (mais de 100 megapixels).';
export const MEDIA_MISSING_OBJECT_MESSAGE = 'O arquivo não está mais no armazenamento. Envie de novo.';

const THUMB_FOLDER = 'media/thumb';
const WEB_FOLDER = 'media/web';
const WATERMARK_FOLDER = 'media/watermark';

type ImageVariants = {
  width: number;
  height: number;
  capturedAt: Date | null;
  cameraModel: string | null;
  thumbKey: string;
  webKey: string;
  watermarkKey: string | null;
};

/**
 * `PROCESS_ASSET`: confere o arquivo recém-enviado pelos bytes e, se é imagem, gera miniatura,
 * versão web e (com `payload.watermark`) a prévia com marca d'água. Tudo em memória.
 * Os `FAILED` daqui são definitivos (o job termina `DONE`); outro erro volta à fila.
 */
@Injectable()
export class ProcessAssetHandler implements OnModuleInit {
  private readonly logger = new Logger(ProcessAssetHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly jobs: MediaJobRegistry,
    private readonly watermarks: MediaWatermarkRegistry,
  ) {}

  onModuleInit(): void {
    configureSharp();
    this.jobs.register(MEDIA_JOB_PROCESS_ASSET, (job) => this.handle(job));
  }

  async handle(job: MediaJob): Promise<void> {
    if (!job.assetId) return;
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id: job.assetId, tenantId: job.tenantId } });
    if (!asset || asset.status !== 'PROCESSING') return;

    const head = await this.storage.getPrivateObject(asset.storageKey, { start: 0, end: MEDIA_SNIFF_BYTES - 1 });
    if (!head) return this.fail(asset.id, MEDIA_MISSING_OBJECT_MESSAGE);
    const type = findMediaFileType(asset.storageKey);
    if (!type || !matchesMediaFileType(type, head)) {
      await this.storage.deletePrivateObject(asset.storageKey);
      return this.fail(asset.id, MEDIA_WRONG_TYPE_MESSAGE);
    }

    let image: ImageVariants | null = null;
    if (type.group === 'IMAGE') {
      const written: string[] = [];
      try {
        image = await this.processImage(asset, job, written);
      } catch (err) {
        await this.dropQuietly(written);
        if (err instanceof MediaImageTooLargeError) return this.fail(asset.id, MEDIA_TOO_MANY_PIXELS_MESSAGE);
        throw err;
      }
      if (!image) return this.fail(asset.id, MEDIA_MISSING_OBJECT_MESSAGE);
    }

    const { count } = await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, status: 'PROCESSING' },
      data: {
        // Moderação só para o que veio de link e ainda não foi aprovado (reprocessar não devolve à fila).
        status: asset.source === 'UPLOAD_LINK' && !asset.reviewedAt ? 'IN_REVIEW' : 'ACTIVE',
        processingError: null,
        ...(image ?? {}),
      },
    });
    const fresh = image ? [image.thumbKey, image.webKey, image.watermarkKey].filter((k): k is string => !!k) : [];
    if (count === 0) {
      // Cancelado ou apagado enquanto processava: as variantes novas não têm dono.
      await this.dropQuietly(fresh);
      return;
    }
    if (image) {
      // Reprocessamento: as variantes da rodada anterior saem do storage.
      const old = [asset.thumbKey, asset.webKey, asset.watermarkKey].filter(
        (k): k is string => !!k && !fresh.includes(k),
      );
      await this.dropQuietly(old);
    }
  }

  /** `null` se o objeto sumiu entre a conferência e o download. */
  private async processImage(asset: MediaAsset, job: MediaJob, written: string[]): Promise<ImageVariants | null> {
    // Só até o tamanho conferido no `complete`: um objeto trocado por outro maior não entra inteiro na memória.
    const size = Number(asset.sizeBytes);
    if (size <= 0) return null;
    const original = await this.storage.getPrivateObject(asset.storageKey, { start: 0, end: size - 1 });
    if (!original) return null;

    const info = await readImageInfo(original);
    const put = async (folder: string, ext: string, contentType: string, body: Buffer): Promise<string> => {
      const { key } = await this.storage.putPrivateObject({ tenantId: asset.tenantId, folder, ext, contentType, body });
      written.push(key);
      return key;
    };
    const thumbKey = await put(THUMB_FOLDER, 'webp', 'image/webp', await makeThumb(original));
    const web = await makeWeb(original);
    const webKey = await put(WEB_FOLDER, 'jpg', 'image/jpeg', web);

    let watermarkKey: string | null = null;
    if (wantsWatermark(job.payload)) {
      const opts = await this.watermarks.resolve(asset.tenantId);
      const logo =
        opts.logoKey && privateKeyBelongsToTenant(opts.logoKey, asset.tenantId)
          ? await this.storage.getPrivateObject(opts.logoKey)
          : null;
      const marked = await renderWatermark(web, { text: opts.text, opacity: opts.opacity, logo });
      watermarkKey = await put(WATERMARK_FOLDER, 'jpg', 'image/jpeg', marked);
    }
    return { ...info, thumbKey, webKey, watermarkKey };
  }

  private async fail(assetId: string, message: string): Promise<void> {
    await this.prisma.mediaAsset.updateMany({
      where: { id: assetId, status: 'PROCESSING' },
      data: { status: 'FAILED', processingError: message },
    });
  }

  /** Limpeza de sobra: a falha fica no log e não muda o resultado do job. */
  private async dropQuietly(keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.storage.deletePrivateObject(key);
      } catch (err) {
        this.logger.warn(`Variante ${key} não foi apagada: ${(err as Error).message}`);
      }
    }
  }
}

function wantsWatermark(payload: unknown): boolean {
  return !!payload && typeof payload === 'object' && (payload as { watermark?: unknown }).watermark === true;
}
