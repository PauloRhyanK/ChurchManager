import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { MediaPhotoSettings } from '@prisma/client';
import sharp from 'sharp';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService, privateKeyBelongsToTenant } from '../../storage/private-storage.service';
import { renderWatermark } from '../processing/image-variants';
import type { MediaWatermarkOptions } from '../worker/media-watermark.registry';
import type { PreviewWatermarkDto, PutPhotoSettingsDto } from './dto/photos.dto';
import { ALBUM_TX } from './photos.constants';

export type PhotoSettingsDto = {
  watermarkText: string | null;
  watermarkAssetId: string | null;
  watermarkOpacity: number;
  offerDays: number;
  notifyEmails: string[];
  /** `null` = texto padrão. */
  contributionText: string | null;
  lastDaysNotice: number;
};

const BAD_LOGO = "A marca d'água precisa ser um PNG ativo do acervo.";
const SAMPLE = { width: 800, height: 533, channels: 3 as const, background: { r: 140, g: 144, b: 150 } };

export function toPhotoSettingsDto(s: MediaPhotoSettings): PhotoSettingsDto {
  return {
    watermarkText: s.watermarkText,
    watermarkAssetId: s.watermarkAssetId,
    watermarkOpacity: s.watermarkOpacity,
    offerDays: s.offerDays,
    notifyEmails: s.notifyEmails,
    contributionText: s.contributionText,
    lastDaysNotice: s.lastDaysNotice,
  };
}

/** Configurações das fotos do culto: marca d'água, prazo de guarda, oferta e e-mails avisados. */
@Injectable()
export class PhotoSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: PrivateStorageService,
  ) {}

  /** Cria com os padrões do schema na primeira leitura. */
  async get(tenantId: string): Promise<MediaPhotoSettings> {
    return this.prisma.mediaPhotoSettings.upsert({ where: { tenantId }, create: { tenantId }, update: {} });
  }

  /** Não refaz prévia nenhuma: isso é "refazer marca d'água", álbum a álbum. */
  async put(user: AuthUser, dto: PutPhotoSettingsDto): Promise<PhotoSettingsDto> {
    const { tenantId } = user;
    const data = {
      watermarkText: dto.watermarkText ?? null,
      watermarkAssetId: dto.watermarkAssetId ?? null,
      watermarkOpacity: dto.watermarkOpacity,
      offerDays: dto.offerDays,
      notifyEmails: dto.notifyEmails,
      contributionText: dto.contributionText ?? null,
      lastDaysNotice: dto.lastDaysNotice,
    };
    if (data.watermarkAssetId) await this.logoOrThrow(tenantId, data.watermarkAssetId);
    const before = await this.get(tenantId);
    const after = await this.prisma.$transaction(async (tx) => {
      const row = await tx.mediaPhotoSettings.update({ where: { tenantId }, data });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: 'media',
          entityType: 'MediaPhotoSettings',
          entityId: row.id,
          action: 'UPDATE',
          before: toPhotoSettingsDto(before),
          after: toPhotoSettingsDto(row),
        },
        tx,
      );
      return row;
    }, ALBUM_TX);
    return toPhotoSettingsDto(after);
  }

  /** Imagem de exemplo com a marca do corpo, sem gravar nada. */
  async preview(tenantId: string, dto: PreviewWatermarkDto): Promise<{ dataUrl: string }> {
    const logoKey = dto.watermarkAssetId ? await this.logoOrThrow(tenantId, dto.watermarkAssetId) : null;
    const text = dto.watermarkText || (await this.churchName(tenantId));
    const sample = await sharp({ create: SAMPLE }).jpeg().toBuffer();
    const logo = logoKey ? await this.storage.getPrivateObject(logoKey) : null;
    const image = await renderWatermark(sample, { text, opacity: dto.watermarkOpacity, logo }).catch((err: unknown) => {
      if (logo) throw new UnprocessableEntityException(BAD_LOGO);
      throw err;
    });
    return { dataUrl: `data:image/jpeg;base64,${image.toString('base64')}` };
  }

  /** Logo, se ainda vale; senão o texto; senão o nome da igreja. */
  async watermarkOptions(tenantId: string): Promise<MediaWatermarkOptions> {
    const s = await this.get(tenantId);
    return {
      text: s.watermarkText || (await this.churchName(tenantId)),
      opacity: s.watermarkOpacity,
      logoKey: s.watermarkAssetId ? await this.logoKey(tenantId, s.watermarkAssetId) : null,
    };
  }

  private async logoOrThrow(tenantId: string, assetId: string): Promise<string> {
    const key = await this.logoKey(tenantId, assetId);
    if (!key) throw new UnprocessableEntityException(BAD_LOGO);
    return key;
  }

  private async logoKey(tenantId: string, assetId: string): Promise<string | null> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, tenantId, inLibrary: true, status: 'ACTIVE', contentType: 'image/png', archivedAt: null },
      select: { storageKey: true },
    });
    return asset && privateKeyBelongsToTenant(asset.storageKey, tenantId) ? asset.storageKey : null;
  }

  private async churchName(tenantId: string): Promise<string> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
    return tenant?.name ?? '';
  }
}
