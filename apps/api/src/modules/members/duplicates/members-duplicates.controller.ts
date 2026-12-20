import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { ListDuplicatesQueryDto, MergeDto } from './members-duplicates.dto';
import { MembersDuplicatesService } from './members-duplicates.service';

const actorOf = (u: AuthUser) => ({ id: u.userId });

/** Duplicados. Mostra CPF inteiro dos dois lados, por isso exige editar Pessoas. */
@Controller('admin/tenants/me/members/duplicates')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT)
export class MembersDuplicatesController {
  constructor(private readonly svc: MembersDuplicatesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListDuplicatesQueryDto) {
    return this.svc.list(user.tenantId, q);
  }

  @Post('scan')
  scan(@CurrentUser() user: AuthUser) {
    return this.svc.scan(user.tenantId, actorOf(user));
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(user.tenantId, id);
  }

  @Post(':id/merge')
  merge(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MergeDto) {
    return this.svc.merge(user.tenantId, actorOf(user), id, dto);
  }

  @Post(':id/dismiss')
  dismiss(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.dismiss(user.tenantId, actorOf(user), id);
  }
}
