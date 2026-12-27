import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { ApproveLinkDto, LinkDetailQueryDto, ListSiteRequestsQueryDto, RejectChangeDto, SiteReasonDto } from './site.dto';
import { SiteChangeRequestsService } from './site-change-requests.service';
import { SiteLinkRequestsService } from './site-link-requests.service';

const actorOf = (u: AuthUser) => ({ id: u.userId });

/** Pedidos vindos do site. Mostram CPF completo: exigem editar Pessoas também para ler. */
@Controller('admin/tenants/me/members/site-requests')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
export class SiteRequestsController {
  constructor(
    private readonly links: SiteLinkRequestsService,
    private readonly changes: SiteChangeRequestsService,
  ) {}

  @Get('summary')
  summary(@CurrentUser() user: AuthUser) {
    return this.links.summary(user.tenantId);
  }

  @Get('links')
  listLinks(@CurrentUser() user: AuthUser, @Query() q: ListSiteRequestsQueryDto) {
    return this.links.list(user.tenantId, q);
  }

  @Get('links/:id')
  linkDetail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: LinkDetailQueryDto) {
    return this.links.detail(user.tenantId, id, q.memberId);
  }

  @Post('links/:id/approve')
  @HttpCode(200)
  approveLink(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveLinkDto) {
    return this.links.approve(user.tenantId, actorOf(user), id, dto);
  }

  @Post('links/:id/reject')
  @HttpCode(200)
  rejectLink(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SiteReasonDto) {
    return this.links.reject(user.tenantId, actorOf(user), id, dto);
  }

  @Get('changes')
  listChanges(@CurrentUser() user: AuthUser, @Query() q: ListSiteRequestsQueryDto) {
    return this.changes.list(user.tenantId, q);
  }

  @Post('changes/:id/approve')
  @HttpCode(200)
  approveChange(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.changes.approve(user.tenantId, actorOf(user), id);
  }

  @Post('changes/:id/reject')
  @HttpCode(200)
  rejectChange(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectChangeDto) {
    return this.changes.reject(user.tenantId, actorOf(user), id, dto);
  }
}

/** Conta do site ligada à ficha (aba Privacidade). */
@Controller('admin/tenants/me/members')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
export class SiteAccountController {
  constructor(private readonly links: SiteLinkRequestsService) {}

  @Delete(':id/site-account')
  unlink(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SiteReasonDto) {
    return this.links.unlink(user.tenantId, actorOf(user), id, dto.reason);
  }
}
