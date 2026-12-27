import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { Paged } from '../../../common/pagination';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { UploadBatchesService } from './upload-batches.service';
import { ListUploadBatchesQueryDto, ReviewUploadBatchDto, type UploadBatchDto } from './upload-links.dto';

/** Recebidos: os lotes que chegaram pelos links de envio (painel). */
@Controller('admin/tenants/me/media/upload-batches')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class UploadBatchesController {
  constructor(private readonly batches: UploadBatchesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListUploadBatchesQueryDto): Promise<Paged<UploadBatchDto>> {
    return this.batches.list(user, q);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<UploadBatchDto & { consentText: string }> {
    return this.batches.get(user, id);
  }

  @Post(':id/review')
  @HttpCode(200)
  @RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.EDIT })
  review(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewUploadBatchDto,
  ): Promise<{ updated: number }> {
    return this.batches.review(user, id, dto);
  }

  /** Pedido de retirada: só a coordenação. */
  @Delete(':id')
  @RequireMediaAccess({ module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ deleted: number }> {
    return this.batches.remove(user, id);
  }
}
