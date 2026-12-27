import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { MediaPosterInterceptor } from '../upload/media-poster.interceptor';
import { PublicUploadService } from './public-upload.service';
import {
  BatchTokenDto,
  CompleteLinkUploadDto,
  CreateBatchDto,
  LinkUploadPartsDto,
  OpenLinkUploadDto,
  type PublicUploadPageDto,
} from './upload-links.dto';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A página lê a situação a cada 3 s. */
const READS = { public: { limit: 60, ttl: MINUTE } };
const NEW_BATCHES = { public: { limit: 5, ttl: HOUR } };
const FILE_CALLS = { public: { limit: 600, ttl: HOUR } };

/** Envio de fotos e vídeos por link, sem login. Limites por IP em cada rota (especificação, seção 3.5). */
@Controller('public/tenants/:slug/media/upload-links')
@SkipThrottle({ links: true, platform: true })
export class PublicUploadLinksController {
  constructor(private readonly publicUpload: PublicUploadService) {}

  @Get(':token')
  @Throttle(READS)
  @Header('Cache-Control', 'no-store')
  page(@Param('slug') slug: string, @Param('token') token: string): Promise<PublicUploadPageDto> {
    return this.publicUpload.page(slug, token);
  }

  @Post(':token/batches')
  @Throttle(NEW_BATCHES)
  createBatch(@Param('slug') slug: string, @Param('token') token: string, @Body() dto: CreateBatchDto) {
    return this.publicUpload.createBatch(slug, token, dto);
  }

  @Post(':token/batches/status')
  @HttpCode(200)
  @Throttle(READS)
  status(@Param('slug') slug: string, @Param('token') token: string, @Body() dto: BatchTokenDto) {
    return this.publicUpload.status(slug, token, dto);
  }

  @Post(':token/batches/finish')
  @HttpCode(200)
  finish(@Param('slug') slug: string, @Param('token') token: string, @Body() dto: BatchTokenDto) {
    return this.publicUpload.finish(slug, token, dto);
  }

  @Post(':token/uploads')
  @Throttle(FILE_CALLS)
  openUpload(@Param('slug') slug: string, @Param('token') token: string, @Body() dto: OpenLinkUploadDto) {
    return this.publicUpload.openUpload(slug, token, dto);
  }

  @Post(':token/uploads/:assetId/parts')
  @Throttle(FILE_CALLS)
  parts(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: LinkUploadPartsDto,
  ) {
    return this.publicUpload.parts(slug, token, assetId, dto);
  }

  @Post(':token/uploads/:assetId/complete')
  @Throttle(FILE_CALLS)
  async complete(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: CompleteLinkUploadDto,
  ) {
    const asset = await this.publicUpload.complete(slug, token, assetId, dto);
    return { assetId: asset.id, status: asset.status };
  }

  @Post(':token/uploads/:assetId/poster')
  @Throttle(FILE_CALLS)
  @UseInterceptors(MediaPosterInterceptor)
  async poster(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: BatchTokenDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const asset = await this.publicUpload.poster(slug, token, assetId, dto.batchToken, { buffer: file?.buffer as Buffer });
    return { assetId: asset.id };
  }

  @Post(':token/uploads/:assetId/cancel')
  @HttpCode(204)
  @Throttle(FILE_CALLS)
  async cancel(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: BatchTokenDto,
  ): Promise<void> {
    await this.publicUpload.cancel(slug, token, assetId, dto);
  }
}
