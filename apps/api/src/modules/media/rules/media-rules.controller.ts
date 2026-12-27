import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { CreateRuleDto, RuleOrderDto, RuleRunsQueryDto, UpdateRuleDto } from './dto/rule.dto';
import { MediaRulesService } from './media-rules.service';

const ADMIN_VIEW = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW };
const ADMIN_EDIT = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT };

/** Regras automáticas do quadro. */
@Controller('admin/tenants/me/media/rules')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(ADMIN_VIEW)
export class MediaRulesController {
  constructor(private readonly rules: MediaRulesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.rules.list(user.tenantId);
  }

  @Get('runs')
  runs(@CurrentUser() user: AuthUser, @Query() query: RuleRunsQueryDto) {
    return this.rules.runs(user.tenantId, query);
  }

  @Post()
  @RequireMediaAccess(ADMIN_EDIT)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRuleDto) {
    return this.rules.create(user, dto);
  }

  @Post('preview')
  @HttpCode(200)
  @RequireMediaAccess(ADMIN_EDIT)
  preview(@CurrentUser() user: AuthUser, @Body() dto: CreateRuleDto) {
    return this.rules.preview(user.tenantId, dto);
  }

  /** Antes das rotas com `:id`: `order` nunca cai no `:id`. */
  @Put('order')
  @RequireMediaAccess(ADMIN_EDIT)
  reorder(@CurrentUser() user: AuthUser, @Body() dto: RuleOrderDto) {
    return this.rules.reorder(user, dto.ids);
  }

  @Patch(':id')
  @RequireMediaAccess(ADMIN_EDIT)
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRuleDto) {
    return this.rules.update(user, id, dto);
  }

  @Delete(':id')
  @RequireMediaAccess(ADMIN_EDIT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rules.remove(user, id);
  }
}
