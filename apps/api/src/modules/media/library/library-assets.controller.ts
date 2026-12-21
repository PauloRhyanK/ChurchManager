import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { Paged } from '../../../common/pagination';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import type { MediaAssetDto } from '../assets/media-asset.dto';
import {
  BatchAssetsDto,
  DownloadQueryDto,
  FacetsQueryDto,
  ListAssetsQueryDto,
  ReviewAssetDto,
  SetTagsDto,
  UpdateAssetDto,
} from './dto/library.dto';
import { LibraryActionsService } from './library-actions.service';
import { LibraryAssetsService, type AssetFacets } from './library-assets.service';
import { LibraryDeleteService } from './library-delete.service';

/** Atalhos para as rotas de escrita das próximas tarefas. */
export const EDIT = () => RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.EDIT });
export const ADMIN = () => RequireMediaAccess({ module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT });

/**
 * Registrado antes de `MediaAssetsController` (dono de `assets/:id`): rotas fixas como
 * `assets/facets` precisam vir antes de `:id`. Aqui, as fixas também vêm antes das de `:id`.
 */
@Controller('admin/tenants/me/media/assets')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class LibraryAssetsController {
  constructor(
    private readonly library: LibraryAssetsService,
    private readonly actions: LibraryActionsService,
    private readonly remover: LibraryDeleteService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListAssetsQueryDto): Promise<Paged<MediaAssetDto>> {
    return this.library.list(user, q);
  }

  @Get('facets')
  facets(@CurrentUser() user: AuthUser, @Query() q: FacetsQueryDto): Promise<AssetFacets> {
    return this.library.facets(user, q);
  }

  @Post('batch')
  @EDIT()
  batch(@CurrentUser() user: AuthUser, @Body() dto: BatchAssetsDto): Promise<{ updated: number }> {
    return this.actions.batch(user, dto);
  }

  @Get(':id/download')
  download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: DownloadQueryDto) {
    return this.library.download(user, id, q.variant);
  }

  @Get(':id/play')
  play(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.play(user, id);
  }

  @Patch(':id')
  @EDIT()
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAssetDto) {
    return this.actions.update(user, id, dto);
  }

  @Put(':id/tags')
  @EDIT()
  setTags(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetTagsDto) {
    return this.actions.setTags(user, id, dto.names);
  }

  @Post(':id/review')
  @EDIT()
  review(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewAssetDto) {
    return this.actions.review(user, id, dto);
  }

  @Post(':id/archive')
  @EDIT()
  archive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.actions.setArchived(user, id, true);
  }

  @Post(':id/restore')
  @EDIT()
  restore(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.actions.setArchived(user, id, false);
  }

  @Delete(':id')
  @ADMIN()
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.remover.deleteForever(user, id);
  }
}
