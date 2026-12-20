import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import {
  AgendaQueryDto,
  ClosePeriodDto,
  PeriodHistoryQueryDto,
  PeriodYearQueryDto,
  RejectEntryDto,
  ReopenPeriodDto,
} from './dto/payables.dto';
import { LedgerPayablesService } from './ledger-payables.service';
import { LedgerPeriodClosesService } from './ledger-period-closes.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const ADMIN_VIEW = () => RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.VIEW);
const ADMIN_EDIT = () => RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.EDIT);

@Controller('admin/tenants/me/ledger')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerPayablesController {
  constructor(
    private readonly payables: LedgerPayablesService,
    private readonly closes: LedgerPeriodClosesService,
  ) {}

  @Get('payables/agenda') @VIEW()
  agenda(@CurrentUser() u: AuthUser, @Query() q: AgendaQueryDto) {
    return this.payables.agenda(u.tenantId, q);
  }

  @Get('payables/summary') @VIEW()
  summary(@CurrentUser() u: AuthUser) {
    return this.payables.summary(u.tenantId);
  }

  @Get('payables/approvals') @ADMIN_VIEW()
  approvals(@CurrentUser() u: AuthUser) {
    return this.payables.pendingApprovals(u.tenantId);
  }

  @Post('payables/approvals/:id/approve') @ADMIN_EDIT() @HttpCode(200)
  approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payables.approve(u.tenantId, u.userId, id);
  }

  @Post('payables/approvals/:id/reject') @ADMIN_EDIT() @HttpCode(200)
  reject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectEntryDto) {
    return this.payables.reject(u.tenantId, u.userId, id, dto.reason);
  }

  @Get('period-closes') @ADMIN_VIEW()
  grid(@CurrentUser() u: AuthUser, @Query() q: PeriodYearQueryDto) {
    return this.closes.grid(u.tenantId, q.year);
  }

  @Get('period-closes/history') @ADMIN_VIEW()
  history(@CurrentUser() u: AuthUser, @Query() q: PeriodHistoryQueryDto) {
    return this.closes.history(u.tenantId, q);
  }

  @Post('period-closes/close') @ADMIN_EDIT() @HttpCode(200)
  close(@CurrentUser() u: AuthUser, @Body() dto: ClosePeriodDto) {
    return this.closes.close(u.tenantId, u.userId, dto);
  }

  @Post('period-closes/reopen') @ADMIN_EDIT() @HttpCode(200)
  reopen(@CurrentUser() u: AuthUser, @Body() dto: ReopenPeriodDto) {
    return this.closes.reopen(u.tenantId, u.userId, dto);
  }
}
