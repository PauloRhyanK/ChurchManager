import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { BeginUploadDto } from './dto/begin-upload.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { UploadPartsDto } from './dto/upload-parts.dto';
import { MediaPosterInterceptor } from './media-poster.interceptor';
import { MediaUploadService } from './media-upload.service';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadParts } from './media-upload.types';

/** Envio de arquivos do acervo pelo painel (origem `TEAM`). */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
// Envio em lote: 3 arquivos por vez, cada um com várias chamadas; o padrão de 30 por minuto não basta.
@Throttle({ public: { limit: 600, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(
  { module: PermissionModule.MEDIA, level: PermissionLevel.EDIT },
  { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.EDIT },
)
export class MediaUploadsController {
  constructor(private readonly uploads: MediaUploadService) {}

  @Post('uploads')
  async begin(@CurrentUser() user: AuthUser, @Body() dto: BeginUploadDto): Promise<MediaUploadBegin> {
    const ctx = { ...this.context(user), uploadedBy: await this.uploads.uploader(user), collectionId: dto.collectionId ?? null };
    return this.uploads.begin(ctx, {
      fileName: dto.fileName,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
      kind: dto.kind,
      width: dto.width ?? null,
      height: dto.height ?? null,
      durationSeconds: dto.durationSeconds ?? null,
    });
  }

  @Post('uploads/:assetId/parts')
  async parts(
    @CurrentUser() user: AuthUser,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: UploadPartsDto,
  ): Promise<MediaUploadParts> {
    return this.uploads.parts(this.context(user), assetId, dto.numbers);
  }

  @Post('uploads/:assetId/complete')
  async complete(
    @CurrentUser() user: AuthUser,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: CompleteUploadDto,
  ) {
    const parts = dto.parts?.map((p) => ({ number: p.number, etag: p.etag }));
    const asset = await this.uploads.complete(this.context(user), assetId, parts);
    return { assetId: asset.id, status: asset.status };
  }

  @Post('uploads/:assetId/poster')
  @UseInterceptors(MediaPosterInterceptor)
  async poster(
    @CurrentUser() user: AuthUser,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const asset = await this.uploads.poster(this.context(user), assetId, { buffer: file?.buffer as Buffer });
    return { assetId: asset.id };
  }

  @Delete('uploads/:assetId')
  @HttpCode(204)
  async cancel(@CurrentUser() user: AuthUser, @Param('assetId', ParseUUIDPipe) assetId: string): Promise<void> {
    await this.uploads.cancel(this.context(user), assetId);
  }

  /** Contexto do painel. Só `begin` grava o autor; nas outras rotas o contexto serve para conferir o dono. */
  private context(user: AuthUser): MediaUploadContext {
    return { tenantId: user.tenantId, source: 'TEAM', inLibrary: true, uploadedBy: null, collectionId: null };
  }
}
