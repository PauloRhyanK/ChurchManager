import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { CreateCollectionDto, UpdateCollectionDto } from './dto/library.dto';
import { MediaCollectionsService, type CollectionNode } from './media-collections.service';

const EDIT = { module: PermissionModule.MEDIA, level: PermissionLevel.EDIT };

@Controller('admin/tenants/me/media/collections')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class MediaCollectionsController {
  constructor(private readonly collections: MediaCollectionsService) {}

  @Get()
  tree(@CurrentUser() user: AuthUser): Promise<CollectionNode[]> {
    return this.collections.tree(user.tenantId);
  }

  @Post()
  @RequireMediaAccess(EDIT)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCollectionDto): Promise<CollectionNode> {
    return this.collections.create(user, dto);
  }

  @Patch(':id')
  @RequireMediaAccess(EDIT)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCollectionDto,
  ): Promise<CollectionNode> {
    return this.collections.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireMediaAccess(EDIT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.collections.remove(user, id);
  }
}
