import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { Paged } from '../../../common/pagination';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import type { MediaAssetDto } from '../assets/media-asset.dto';
import { FacetsQueryDto, ListAssetsQueryDto } from './dto/library.dto';
import { LibraryAssetsService, type AssetFacets } from './library-assets.service';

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
  constructor(private readonly library: LibraryAssetsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListAssetsQueryDto): Promise<Paged<MediaAssetDto>> {
    return this.library.list(user, q);
  }

  @Get('facets')
  facets(@CurrentUser() user: AuthUser, @Query() q: FacetsQueryDto): Promise<AssetFacets> {
    return this.library.facets(user, q);
  }
}
