import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { BirthdaysQueryDto, CardsQueryDto, ReportQueryDto } from './members-reports.dto';
import { MembersReportsService } from './members-reports.service';

/** Aniversariantes, relatórios e dados das carteirinhas (só leitura). */
@Controller('admin/tenants/me/members')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.VIEW)
export class MembersReportsController {
  constructor(private readonly svc: MembersReportsService) {}

  @Get('birthdays')
  birthdays(@CurrentUser() user: AuthUser, @Query() q: BirthdaysQueryDto) {
    return this.svc.birthdays(user.tenantId, q);
  }

  @Get('reports/summary')
  summary(@CurrentUser() user: AuthUser, @Query() q: ReportQueryDto) {
    return this.svc.summary(user.tenantId, q);
  }

  @Get('cards')
  cards(@CurrentUser() user: AuthUser, @Query() q: CardsQueryDto) {
    return this.svc.cards(user.tenantId, q);
  }
}
