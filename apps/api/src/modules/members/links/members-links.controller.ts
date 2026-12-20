import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AcceptBatchDto, CreateFromPayersDto, ListLinksQueryDto } from './members-links.dto';
import { MembersLinksService } from './members-links.service';

const actorOf = (u: AuthUser) => ({ id: u.userId });

/** Vínculos com pagadores e inscritos existentes (editar Pessoas). */
@Controller('admin/tenants/me/members/links')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
export class MembersLinksController {
  constructor(private readonly svc: MembersLinksService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListLinksQueryDto) {
    return this.svc.list(user.tenantId, q);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser) {
    return this.svc.summary(user.tenantId);
  }

  @Post('scan')
  scan(@CurrentUser() user: AuthUser) {
    return this.svc.scan(user.tenantId, actorOf(user));
  }

  @Post('accept-batch')
  acceptBatch(@CurrentUser() user: AuthUser, @Body() dto: AcceptBatchDto) {
    return this.svc.acceptBatch(user.tenantId, actorOf(user), dto);
  }

  @Post('create-from-payers')
  createFromPayers(@CurrentUser() user: AuthUser, @Body() dto: CreateFromPayersDto) {
    return this.svc.createFromPayers(user.tenantId, actorOf(user), dto);
  }

  @Post(':id/accept')
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.accept(user.tenantId, actorOf(user), id);
  }

  @Post(':id/reject')
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.reject(user.tenantId, actorOf(user), id);
  }
}

/** Inscrições e ingressos da pessoa (aba Eventos da ficha). Só leitura. */
@Controller('admin/tenants/me/members')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.VIEW)
export class MembersEventsController {
  constructor(private readonly svc: MembersLinksService) {}

  @Get(':id/events')
  events(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.memberEvents(user.tenantId, id);
  }
}
