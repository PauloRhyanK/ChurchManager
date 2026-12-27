import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { MediaAccessGuard } from '../../access/media-access.guard';
import { RequireMediaAccess } from '../../access/require-media-access.decorator';
import { CourtesyDto, FreeDto, PackagesQueryDto, PublishDto } from './dto/offer.dto';
import { MediaAlbumOfferService } from './media-album-offer.service';

const PHOTOS_VIEW = { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.VIEW };
const PHOTOS_EDIT = { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.EDIT };
const ADMIN_VIEW = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW };
const ADMIN_EDIT = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT };

/** Publicar o álbum e acompanhar a oferta. Publicar, liberar sem custo e dar cortesia são da coordenação. */
@Controller('admin/tenants/me/media/albums/:id')
@SkipThrottle({ links: true, platform: true })
@Throttle({ public: { limit: 120, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(PHOTOS_VIEW, ADMIN_VIEW)
export class AlbumOfferController {
  constructor(private readonly offer: MediaAlbumOfferService) {}

  @Post('publish')
  @HttpCode(200)
  @RequireMediaAccess(ADMIN_EDIT)
  publish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() _dto: PublishDto) {
    return this.offer.publish(user, id);
  }

  @Post('free')
  @HttpCode(200)
  @RequireMediaAccess(ADMIN_EDIT)
  setFree(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FreeDto) {
    return this.offer.setFree(user, id, dto.free);
  }

  @Get('offer')
  summary(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.offer.summary(user, id);
  }

  @Get('packages')
  listPackages(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: PackagesQueryDto) {
    return this.offer.listPackages(user, id, q);
  }

  @Post('packages/:packageId/release')
  @HttpCode(200)
  @RequireMediaAccess(ADMIN_EDIT)
  courtesy(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Body() dto: CourtesyDto,
  ) {
    return this.offer.courtesy(user, id, packageId, dto.note);
  }

  @Post('packages/:packageId/resend-notice')
  @HttpCode(200)
  @RequireMediaAccess(PHOTOS_EDIT, ADMIN_EDIT)
  resendNotice(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('packageId', ParseUUIDPipe) packageId: string,
  ) {
    return this.offer.resendNotice(user, id, packageId);
  }
}
