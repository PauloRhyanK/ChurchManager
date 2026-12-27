import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { DecideMatchesDto, ListMatchesQueryDto, TagPersonDto } from './dto/faces.dto';
import { FacesAccess, FacesAccessGuard } from './faces-access';
import { PersonMatchesService } from './person-matches.service';

/** Quem está nas fotos do álbum: conferir e marcar à mão. */
@Controller('admin/tenants/me/media/albums/:id')
@SkipThrottle({ links: true, platform: true })
@Throttle({ public: { limit: 600, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), FacesAccessGuard)
export class PersonMatchesController {
  constructor(private readonly matches: PersonMatchesService) {}

  @Get('people')
  @FacesAccess('read')
  people(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.matches.people(user.tenantId, id);
  }

  @Get('matches')
  @FacesAccess('read')
  list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: ListMatchesQueryDto) {
    return this.matches.list(user.tenantId, id, q);
  }

  @Post('matches/decide')
  @HttpCode(200)
  @FacesAccess('write')
  decide(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideMatchesDto) {
    return this.matches.decide(user.tenantId, { id: user.userId }, id, dto);
  }

  @Get('photos/:photoId/faces')
  @FacesAccess('read')
  faces(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('photoId', ParseUUIDPipe) photoId: string) {
    return this.matches.faces(user.tenantId, id, photoId);
  }

  @Post('photos/:photoId/people')
  @FacesAccess('write')
  tag(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Body() dto: TagPersonDto,
  ) {
    return this.matches.tag(user.tenantId, { id: user.userId }, id, photoId, dto);
  }

  @Delete('photos/:photoId/people/:matchId')
  @FacesAccess('write')
  untag(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Param('matchId', ParseUUIDPipe) matchId: string,
  ) {
    return this.matches.untag(user.tenantId, { id: user.userId }, id, photoId, matchId);
  }
}
