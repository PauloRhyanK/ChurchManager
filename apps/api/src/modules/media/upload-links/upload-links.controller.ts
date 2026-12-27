import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { Paged } from '../../../common/pagination';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { CreateUploadLinkDto, ListUploadLinksQueryDto, UpdateUploadLinkDto, type UploadLinkDto } from './upload-links.dto';
import { UploadLinksService } from './upload-links.service';

const EDIT = { module: PermissionModule.MEDIA, level: PermissionLevel.EDIT };

/** Links de envio para quem não tem conta (painel). */
@Controller('admin/tenants/me/media/upload-links')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class UploadLinksController {
  constructor(private readonly links: UploadLinksService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListUploadLinksQueryDto): Promise<Paged<UploadLinkDto>> {
    return this.links.list(user, q);
  }

  // Antes de `:id`, senão cairia nele.
  @Get('defaults')
  defaults(@CurrentUser() user: AuthUser): Promise<{ consentText: string; notifyEmails: string[] }> {
    return this.links.defaults(user);
  }

  @Post()
  @RequireMediaAccess(EDIT)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateUploadLinkDto): Promise<UploadLinkDto> {
    return this.links.create(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<UploadLinkDto> {
    return this.links.get(user, id);
  }

  @Patch(':id')
  @RequireMediaAccess(EDIT)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUploadLinkDto,
  ): Promise<UploadLinkDto> {
    return this.links.update(user, id, dto);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequireMediaAccess(EDIT)
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<UploadLinkDto> {
    return this.links.revoke(user, id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequireMediaAccess(EDIT)
  reactivate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<UploadLinkDto> {
    return this.links.reactivate(user, id);
  }

  @Delete(':id')
  @RequireMediaAccess(EDIT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ deleted: true }> {
    return this.links.remove(user, id);
  }

  @Get(':id/qr')
  qr(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ svg: string; pngDataUrl: string }> {
    return this.links.qr(user, id);
  }
}
