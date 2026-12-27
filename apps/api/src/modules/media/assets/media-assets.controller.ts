import { Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { AssetStatusQueryDto } from './dto/asset-status-query.dto';
import type { MediaAssetDto } from './media-asset.dto';
import { MediaAssetsService, type MediaAssetStatusItem } from './media-assets.service';

const ANY_VIEW = [
  { module: PermissionModule.MEDIA, level: PermissionLevel.VIEW },
  { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW },
  { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.VIEW },
];

/**
 * Dono de `assets/:id`: registrado por último em `MediaModule`. Rotas fixas (`assets/status`)
 * vêm antes de `assets/:id` neste controller.
 */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
export class MediaAssetsController {
  constructor(private readonly assets: MediaAssetsService) {}

  @Get('assets/status')
  // Acompanhamento do envio em lote a cada 2 s: o padrão de 30 por minuto não basta.
  @Throttle({ public: { limit: 600, ttl: 60_000 } })
  @RequireMediaAccess(...ANY_VIEW)
  status(@CurrentUser() user: AuthUser, @Query() q: AssetStatusQueryDto): Promise<MediaAssetStatusItem[]> {
    return this.assets.status(user, q.ids);
  }

  @Get('assets/:id')
  @RequireMediaAccess(...ANY_VIEW)
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<MediaAssetDto> {
    return this.assets.getForViewer(user, id);
  }

  @Post('assets/:id/reprocess')
  @RequireMediaAccess({ module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT })
  reprocess(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<MediaAssetDto> {
    return this.assets.reprocess(user, id);
  }
}
