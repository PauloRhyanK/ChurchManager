import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { CompleteUploadDto } from '../upload/dto/complete-upload.dto';
import { UploadPartsDto } from '../upload/dto/upload-parts.dto';
import { AlbumLifecycleService } from './album-lifecycle.service';
import { AlbumPhotosService } from './album-photos.service';
import { AlbumUploadsService } from './album-uploads.service';
import { AlbumsService } from './albums.service';
import {
  AlbumPhotosQueryDto,
  AlbumSourcesQueryDto,
  AlbumUploadDto,
  CloseAlbumDto,
  CreateAlbumDto,
  ListAlbumsQueryDto,
  PhotosBatchDto,
  UpdateAlbumDto,
} from './dto/photos.dto';

const PHOTOS_VIEW = { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.VIEW };
const PHOTOS_EDIT = { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.EDIT };
const ADMIN_VIEW = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW };
const ADMIN_EDIT = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT };

/**
 * Álbuns do culto. Quem só tem `MEDIA` não passa: vê os destaques no acervo.
 * Encerrar e refazer a marca d'água são da coordenação.
 */
@Controller('admin/tenants/me/media/albums')
@SkipThrottle({ links: true, platform: true })
// Envio em lote: 3 fotos por vez, cada uma com várias chamadas; o padrão de 30 por minuto não basta.
@Throttle({ public: { limit: 600, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(PHOTOS_VIEW, ADMIN_VIEW)
export class AlbumsController {
  constructor(
    private readonly albums: AlbumsService,
    private readonly uploads: AlbumUploadsService,
    private readonly photos: AlbumPhotosService,
    private readonly lifecycle: AlbumLifecycleService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListAlbumsQueryDto) {
    return this.albums.list(user, q);
  }

  // Antes de `:id`: o Express casa na ordem de registro.
  @Get('sources')
  sources(@CurrentUser() user: AuthUser, @Query() q: AlbumSourcesQueryDto) {
    return this.albums.sources(user.tenantId, q);
  }

  @Post()
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateAlbumDto) {
    return this.albums.create(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.albums.get(user, id);
  }

  @Patch(':id')
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAlbumDto) {
    return this.albums.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.albums.remove(user, id);
  }

  // ---------- situação ----------

  @Post(':id/close-uploads')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  closeUploads(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.closeUploads(user, id);
  }

  @Post(':id/reopen-uploads')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  reopenUploads(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.reopenUploads(user, id);
  }

  @Post(':id/finish-curation')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  finishCuration(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.finishCuration(user, id);
  }

  @Post(':id/reopen-curation')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  reopenCuration(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.reopenCuration(user, id);
  }

  /** Apaga do bucket o que não é destaque. Não tem volta; o corpo precisa de `confirm: true`. */
  @Post(':id/close')
  @HttpCode(200)
  @RequireMediaAccess(ADMIN_EDIT)
  async close(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() _dto: CloseAlbumDto) {
    const album = await this.lifecycle.close(user.tenantId, id, { id: user.userId });
    return this.albums.toDto(album, user, { photographers: true });
  }

  @Post(':id/rewatermark')
  @HttpCode(200)
  @RequireMediaAccess(ADMIN_EDIT)
  rewatermark(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.photos.rewatermark(user, id);
  }

  // ---------- envio ----------

  @Post(':id/uploads')
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  beginUpload(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AlbumUploadDto) {
    return this.uploads.begin(user, id, dto);
  }

  @Post(':id/uploads/:assetId/parts')
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  uploadParts(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: UploadPartsDto,
  ) {
    return this.uploads.parts(user, id, assetId, dto.numbers);
  }

  @Post(':id/uploads/:assetId/complete')
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  completeUpload(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: CompleteUploadDto,
  ) {
    return this.uploads.complete(user, id, assetId, dto.parts?.map((p) => ({ number: p.number, etag: p.etag })));
  }

  @Delete(':id/uploads/:assetId')
  @HttpCode(204)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  async cancelUpload(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ): Promise<void> {
    await this.uploads.cancel(user, id, assetId);
  }

  // ---------- fotos ----------

  @Get(':id/photos')
  listPhotos(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: AlbumPhotosQueryDto) {
    return this.photos.list(user, id, q);
  }

  @Post(':id/photos/batch')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  batchPhotos(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PhotosBatchDto) {
    return this.photos.batch(user, id, dto);
  }

  @Post(':id/photos/:photoId/reprocess')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  reprocessPhoto(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    return this.photos.reprocess(user, id, photoId);
  }
}
