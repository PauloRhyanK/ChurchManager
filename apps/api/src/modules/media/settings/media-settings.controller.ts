import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { MediaLinksService } from '../requests/request-links';
import { MediaPieceTypesService } from './media-piece-types.service';
import {
  CreatePieceTypeDto,
  ReorderPieceTypesDto,
  UpdatePieceTypeDto,
  UpdateWorkflowSettingsDto,
} from './media-settings.dto';
import { MediaTeamService } from './media-team.service';
import { MediaWorkflowSettingsService, toWorkflowSettingsView } from './media-workflow-settings.service';

const ADMIN_VIEW = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW };
const ADMIN_EDIT = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT };
const TEAM_VIEW = { module: PermissionModule.MEDIA, level: PermissionLevel.VIEW };

/** Configuração de pedidos (tipos de peça e fluxo) e a lista da equipe de mídia. */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(ADMIN_VIEW)
export class MediaSettingsController {
  constructor(
    private readonly pieceTypes: MediaPieceTypesService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly mediaTeam: MediaTeamService,
    private readonly links: MediaLinksService,
  ) {}

  @Get('settings/workflow')
  async getWorkflow(@CurrentUser() user: AuthUser) {
    const settings = await this.workflow.get(user.tenantId);
    return toWorkflowSettingsView(settings, this.links.briefingUrl(user.tenantSlug));
  }

  @Put('settings/workflow')
  @RequireMediaAccess(ADMIN_EDIT)
  async putWorkflow(@CurrentUser() user: AuthUser, @Body() dto: UpdateWorkflowSettingsDto) {
    const settings = await this.workflow.update(user.tenantId, { id: user.userId }, dto);
    return toWorkflowSettingsView(settings, this.links.briefingUrl(user.tenantSlug));
  }

  @Get('settings/piece-types')
  listPieceTypes(@CurrentUser() user: AuthUser) {
    return this.pieceTypes.list(user.tenantId);
  }

  @Post('settings/piece-types')
  @RequireMediaAccess(ADMIN_EDIT)
  createPieceType(@CurrentUser() user: AuthUser, @Body() dto: CreatePieceTypeDto) {
    return this.pieceTypes.create(user.tenantId, { id: user.userId }, dto);
  }

  /** Antes das rotas com `:id`: `order` nunca cai no `:id`. */
  @Put('settings/piece-types/order')
  @RequireMediaAccess(ADMIN_EDIT)
  reorderPieceTypes(@CurrentUser() user: AuthUser, @Body() dto: ReorderPieceTypesDto) {
    return this.pieceTypes.reorder(user.tenantId, { id: user.userId }, dto.ids);
  }

  @Patch('settings/piece-types/:id')
  @RequireMediaAccess(ADMIN_EDIT)
  updatePieceType(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePieceTypeDto,
  ) {
    return this.pieceTypes.update(user.tenantId, { id: user.userId }, id, dto);
  }

  @Delete('settings/piece-types/:id')
  @RequireMediaAccess(ADMIN_EDIT)
  removePieceType(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pieceTypes.remove(user.tenantId, { id: user.userId }, id);
  }

  /** D7: a triagem (MEDIA_ADMIN) e a equipe (MEDIA) escolhem responsável por esta lista. */
  @Get('team')
  @RequireMediaAccess(TEAM_VIEW, ADMIN_VIEW)
  team(@CurrentUser() user: AuthUser) {
    return this.mediaTeam.list(user.tenantId);
  }
}
