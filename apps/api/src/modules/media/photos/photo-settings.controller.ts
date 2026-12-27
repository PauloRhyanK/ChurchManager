import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { PreviewWatermarkDto, PutPhotoSettingsDto } from './dto/photos.dto';
import { PhotoSettingsService, toPhotoSettingsDto } from './photo-settings.service';

/** Configurações das fotos do culto: só a coordenação. */
@Controller('admin/tenants/me/media/settings/photos')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT })
export class PhotoSettingsController {
  constructor(private readonly settings: PhotoSettingsService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    return toPhotoSettingsDto(await this.settings.get(user.tenantId));
  }

  @Put()
  put(@CurrentUser() user: AuthUser, @Body() dto: PutPhotoSettingsDto) {
    return this.settings.put(user, dto);
  }

  @Post('preview')
  @HttpCode(200)
  preview(@CurrentUser() user: AuthUser, @Body() dto: PreviewWatermarkDto) {
    return this.settings.preview(user.tenantId, dto);
  }
}
