import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CreateFieldDefinitionDto,
  PutConsentTermsDto,
  UpdateFieldDefinitionDto,
  UpdateTitleDto,
  UpsertTitleDto,
} from './dto/member.dto';
import { MembersSettingsService } from './members-settings.service';

/** Declarado antes do controller principal: `settings/...` nunca cai em `:id`. */
@Controller('admin/tenants/me/members/settings')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.VIEW)
export class MembersSettingsController {
  constructor(private readonly settings: MembersSettingsService) {}

  /** Filiais, ministérios e cargos ativos, para os seletores. */
  @Get('options')
  options(@CurrentUser() user: AuthUser) {
    return this.settings.options(user.tenantId);
  }

  @Get('titles')
  titles(@CurrentUser() user: AuthUser) {
    return this.settings.listTitles(user.tenantId);
  }

  @Post('titles')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  createTitle(@CurrentUser() user: AuthUser, @Body() dto: UpsertTitleDto) {
    return this.settings.createTitle(user.tenantId, { id: user.userId }, dto);
  }

  @Patch('titles/:id')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  updateTitle(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTitleDto) {
    return this.settings.updateTitle(user.tenantId, { id: user.userId }, id, dto);
  }

  @Delete('titles/:id')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  deleteTitle(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.deleteTitle(user.tenantId, { id: user.userId }, id);
  }

  @Get('fields')
  fields(@CurrentUser() user: AuthUser) {
    return this.settings.listFields(user.tenantId);
  }

  @Post('fields')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  createField(@CurrentUser() user: AuthUser, @Body() dto: CreateFieldDefinitionDto) {
    return this.settings.createField(user.tenantId, { id: user.userId }, dto);
  }

  @Patch('fields/:id')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  updateField(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFieldDefinitionDto) {
    return this.settings.updateField(user.tenantId, { id: user.userId }, id, dto);
  }

  @Delete('fields/:id')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  deleteField(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.deleteField(user.tenantId, { id: user.userId }, id);
  }

  @Get('consent-terms')
  terms(@CurrentUser() user: AuthUser) {
    return this.settings.listTerms(user.tenantId);
  }

  @Put('consent-terms')
  @RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
  putTerms(@CurrentUser() user: AuthUser, @Body() dto: PutConsentTermsDto) {
    return this.settings.putTerms(user.tenantId, { id: user.userId }, dto);
  }
}
