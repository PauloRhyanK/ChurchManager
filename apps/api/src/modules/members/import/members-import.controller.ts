import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PageQueryDto } from '../../../common/pagination';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { ImportBatchDto, StartImportDto } from './members-import.dto';
import { MembersImportService } from './members-import.service';

const actorOf = (u: AuthUser) => ({ id: u.userId });

/** Importação por planilha. Sempre exige editar Pessoas. */
@Controller('admin/tenants/me/members/import')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
export class MembersImportController {
  constructor(private readonly svc: MembersImportService) {}

  @Get('fields')
  fields(@CurrentUser() user: AuthUser) {
    return this.svc.fields(user.tenantId);
  }

  @Post('preview')
  preview(@CurrentUser() user: AuthUser, @Body() dto: ImportBatchDto) {
    return this.svc.preview(user.tenantId, actorOf(user), dto);
  }

  @Get('jobs')
  jobs(@CurrentUser() user: AuthUser, @Query() q: PageQueryDto) {
    return this.svc.list(user.tenantId, q);
  }

  @Post('jobs')
  start(@CurrentUser() user: AuthUser, @Body() dto: StartImportDto) {
    return this.svc.start(user.tenantId, actorOf(user), dto);
  }

  @Get('jobs/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(user.tenantId, id);
  }

  @Post('jobs/:id/batch')
  batch(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ImportBatchDto) {
    return this.svc.batch(user.tenantId, actorOf(user), id, dto);
  }

  @Post('jobs/:id/finish')
  finish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.finish(user.tenantId, actorOf(user), id);
  }
}
