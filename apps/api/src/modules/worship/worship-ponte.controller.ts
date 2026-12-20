import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { PonteCreateSongDto, PonteLyricsDto, PonteSongsQueryDto, PonteUpdateSongDto } from './dto/ponte-lyrics.dto';
import { WorshipPonteSongsService } from './worship-ponte-songs.service';
import { PONTE_KEY_HEADER, WorshipPonteService } from './worship-ponte.service';

/** A chave com que a Ponte do Culto lê o roteiro. Gerar e revogar é de quem cuida das configurações. */
@Controller('admin/tenants/me/worship/ponte-key')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.WORSHIP, PermissionLevel.VIEW)
export class WorshipPonteKeyController {
  constructor(private readonly ponte: WorshipPonteService) {}

  @Get()
  status(@CurrentUser() user: AuthUser) {
    return this.ponte.keyStatus(user.tenantId);
  }

  @Post()
  @HttpCode(200)
  @RequirePermission(PermissionModule.SETTINGS, PermissionLevel.EDIT)
  generate(@CurrentUser() user: AuthUser) {
    return this.ponte.generateKey(user.tenantId);
  }

  @Delete()
  @RequirePermission(PermissionModule.SETTINGS, PermissionLevel.EDIT)
  revoke(@CurrentUser() user: AuthUser) {
    return this.ponte.revokeKey(user.tenantId);
  }
}

/** Culto montado: o catálogo que a Ponte publicou, para o painel montar o culto pelo nome. */
@Controller('admin/tenants/me/worship/ponte')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.WORSHIP, PermissionLevel.VIEW)
export class WorshipPonteCatalogController {
  constructor(private readonly ponte: WorshipPonteService) {}

  @Get('catalog')
  catalog(@CurrentUser() user: AuthUser) {
    return this.ponte.catalog(user.tenantId);
  }
}

/**
 * O que a Ponte do Culto lê: o culto, os momentos e as músicas prontas para
 * executar. Exige a chave da igreja no header `x-ponte-key`. Rate limit: só o
 * throttler `public` (30/min por IP), suficiente para uma consulta a cada 5 s.
 *
 * Culto montado (docs/api/ponte-acoes.md): a mesma chave publica o catálogo da
 * igreja e devolve as ações mudadas na Ponte. Os corpos são objetos livres,
 * reconstruídos campo a campo por `ponte-catalog.ts`/`actions.ts` (campo
 * desconhecido é 400, como no ValidationPipe); o tenant vem só da chave.
 */
@Controller('public/tenants')
@SkipThrottle({ links: true, platform: true })
export class PublicWorshipPonteController {
  constructor(private readonly ponte: WorshipPonteService) {}

  /** Os cultos dos próximos `dias` (1 a 60, padrão 21): id, data, hora e nome. */
  @Get(':slug/worship/services')
  async upcoming(
    @Param('slug') slug: string,
    @Headers(PONTE_KEY_HEADER) key: string | undefined,
    @Query('dias') dias?: string,
  ) {
    return this.ponte.upcomingServices(await this.ponte.authorize(slug, key), Number(dias) || 21);
  }

  @Get(':slug/worship/services/next')
  async next(@Param('slug') slug: string, @Headers(PONTE_KEY_HEADER) key: string | undefined) {
    return this.ponte.nextService(await this.ponte.authorize(slug, key));
  }

  @Get(':slug/worship/services/:id')
  async byId(
    @Param('slug') slug: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers(PONTE_KEY_HEADER) key: string | undefined,
  ) {
    return this.ponte.serviceById(await this.ponte.authorize(slug, key), id);
  }

  @Put(':slug/worship/ponte/catalog')
  async saveCatalog(@Param('slug') slug: string, @Headers(PONTE_KEY_HEADER) key: string | undefined, @Body() body: unknown) {
    return this.ponte.saveCatalog(await this.ponte.authorize(slug, key), body);
  }

  @Put(':slug/worship/services/:serviceId/moments/:momentId/actions')
  async setMomentActions(
    @Param('slug') slug: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @Param('momentId', ParseUUIDPipe) momentId: string,
    @Headers(PONTE_KEY_HEADER) key: string | undefined,
    @Body() body: unknown,
  ) {
    return this.ponte.setMomentActions(await this.ponte.authorize(slug, key), serviceId, momentId, body);
  }
}

/**
 * Letras e slides para o editor da Ponte: buscar, abrir, pré-visualizar (sem
 * gravar), criar e trocar a letra. Mesma chave `x-ponte-key` da leitura do
 * culto; a chave só escreve músicas. Partes e slides saem do organizador e do
 * padrão de slide da igreja, iguais aos do painel.
 */
@Controller('public/tenants')
@SkipThrottle({ links: true, platform: true })
export class PublicWorshipPonteSongsController {
  constructor(
    private readonly ponte: WorshipPonteService,
    private readonly songs: WorshipPonteSongsService,
  ) {}

  @Get(':slug/worship/songs')
  async list(
    @Param('slug') slug: string,
    @Headers(PONTE_KEY_HEADER) key: string | undefined,
    @Query() query: PonteSongsQueryDto,
  ) {
    return this.songs.list(await this.ponte.authorize(slug, key), query.q);
  }

  @Post(':slug/worship/songs/preview')
  @HttpCode(200)
  async preview(@Param('slug') slug: string, @Headers(PONTE_KEY_HEADER) key: string | undefined, @Body() dto: PonteLyricsDto) {
    return this.songs.preview(await this.ponte.authorize(slug, key), dto);
  }

  @Get(':slug/worship/songs/:id')
  async get(
    @Param('slug') slug: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers(PONTE_KEY_HEADER) key: string | undefined,
  ) {
    return this.songs.get(await this.ponte.authorize(slug, key), id);
  }

  @Post(':slug/worship/songs')
  async create(@Param('slug') slug: string, @Headers(PONTE_KEY_HEADER) key: string | undefined, @Body() dto: PonteCreateSongDto) {
    return this.songs.create(await this.ponte.authorize(slug, key), dto);
  }

  @Put(':slug/worship/songs/:id')
  async update(
    @Param('slug') slug: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers(PONTE_KEY_HEADER) key: string | undefined,
    @Body() dto: PonteUpdateSongDto,
  ) {
    return this.songs.update(await this.ponte.authorize(slug, key), id, dto);
  }
}
