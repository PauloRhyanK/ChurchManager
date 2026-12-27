import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AlbumRecognitionService } from './album-recognition.service';
import { PurgeRecognitionDto } from './dto/faces.dto';
import { FacesAccess, FacesAccessGuard } from './faces-access';

/** Andamento do reconhecimento de um álbum. */
@Controller('admin/tenants/me/media/albums/:id/recognition')
@SkipThrottle({ links: true, platform: true })
@Throttle({ public: { limit: 600, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), FacesAccessGuard)
export class AlbumRecognitionController {
  constructor(private readonly recognition: AlbumRecognitionService) {}

  /** Num objeto: resposta vazia não é JSON para o painel. */
  @Get()
  @FacesAccess('read')
  async status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return { recognition: await this.recognition.status(user.tenantId, id) };
  }

  @Post('retry')
  @HttpCode(200)
  @FacesAccess('write')
  retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recognition.retry(user.tenantId, { id: user.userId }, id);
  }

  @Post('purge')
  @HttpCode(200)
  @FacesAccess('coordinator')
  purge(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() _confirm: PurgeRecognitionDto) {
    return this.recognition.purgeNow(user.tenantId, { id: user.userId }, id);
  }
}
