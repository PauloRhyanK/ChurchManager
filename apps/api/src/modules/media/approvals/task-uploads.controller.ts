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
import { CompleteUploadDto } from '../upload/dto/complete-upload.dto';
import { UploadPartsDto } from '../upload/dto/upload-parts.dto';
import { MediaPosterInterceptor } from '../upload/media-poster.interceptor';
import { MediaUploadService } from '../upload/media-upload.service';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadParts } from '../upload/media-upload.types';
import { ApprovalAccessService } from './approval-access.service';
import { BeginTaskUploadDto } from './dto/approval.dto';

/** Envio dos arquivos de uma versão: as rotas do acervo, para quem pode mexer na demanda. */
@Controller('admin/tenants/me/media/tasks/:id/uploads')
@SkipThrottle({ links: true, platform: true })
@Throttle({ public: { limit: 600, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class TaskUploadsController {
  constructor(
    private readonly access: ApprovalAccessService,
    private readonly uploads: MediaUploadService,
  ) {}

  @Post()
  async begin(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BeginTaskUploadDto,
  ): Promise<MediaUploadBegin> {
    const ctx = { ...(await this.context(user, id)), uploadedBy: await this.uploads.uploader(user) };
    return this.uploads.begin(ctx, {
      fileName: dto.fileName,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
      width: dto.width ?? null,
      height: dto.height ?? null,
      durationSeconds: dto.durationSeconds ?? null,
    });
  }

  @Post(':assetId/parts')
  async parts(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: UploadPartsDto,
  ): Promise<MediaUploadParts> {
    return this.uploads.parts(await this.context(user, id), assetId, dto.numbers);
  }

  @Post(':assetId/complete')
  async complete(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: CompleteUploadDto,
  ) {
    const parts = dto.parts?.map((p) => ({ number: p.number, etag: p.etag }));
    const asset = await this.uploads.complete(await this.context(user, id), assetId, parts);
    return { assetId: asset.id, status: asset.status };
  }

  @Post(':assetId/poster')
  @UseInterceptors(MediaPosterInterceptor)
  async poster(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const asset = await this.uploads.poster(await this.context(user, id), assetId, { buffer: file?.buffer as Buffer });
    return { assetId: asset.id };
  }

  @Delete(':assetId')
  @HttpCode(204)
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ): Promise<void> {
    await this.uploads.cancel(await this.context(user, id), assetId);
  }

  /**
   * Arquivo fora do acervo, com o lote = a demanda (D1): é por ele que o envio confere o dono. `exactSize`
   * sela o conteúdo ao concluir; sem isso a URL de envio ainda trocaria o arquivo de uma versão já enviada.
   */
  private async context(user: AuthUser, taskId: string): Promise<MediaUploadContext> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    return {
      tenantId: task.tenantId,
      source: 'TASK',
      inLibrary: false,
      uploadedBy: null,
      uploadBatchId: task.id,
      exactSize: true,
    };
  }
}
