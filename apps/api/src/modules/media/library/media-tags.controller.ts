import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { RenameTagDto, TagSearchQueryDto } from './dto/library.dto';
import { MediaTagsService } from './media-tags.service';

const ADMIN = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT };

@Controller('admin/tenants/me/media/tags')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class MediaTagsController {
  constructor(private readonly tags: MediaTagsService) {}

  @Get()
  search(@CurrentUser() user: AuthUser, @Query() query: TagSearchQueryDto) {
    return this.tags.search(user.tenantId, query.q);
  }

  @Patch(':id')
  @RequireMediaAccess(ADMIN)
  rename(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenameTagDto) {
    return this.tags.rename(user.tenantId, id, dto.name);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireMediaAccess(ADMIN)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.tags.remove(user.tenantId, id);
  }
}
