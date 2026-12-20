import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { ReportQueryDto } from './ledger-reports.dto';
import { LedgerReportsService } from './ledger-reports.service';

/** Visão geral e relatórios do livro-caixa. Só leitura: `FINANCIAL` VIEW. */
@Controller('admin/tenants/me/ledger/reports')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW)
export class LedgerReportsController {
  constructor(private readonly reports: LedgerReportsService) {}

  /** Filiais ativas para o filtro (não exige a permissão de Igreja nem de Membros). */
  @Get('branches')
  branches(@CurrentUser() u: AuthUser) {
    return this.reports.branches(u.tenantId);
  }

  @Get('overview')
  overview(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.overview(u.tenantId, q);
  }

  @Get('dre')
  dre(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.dre(u.tenantId, q);
  }

  @Get('cash-flow')
  cashFlow(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.cashFlow(u.tenantId, q);
  }

  @Get('cost-centers')
  costCenters(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.costCenters(u.tenantId, q);
  }

  @Get('by-category')
  byCategory(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.byCategory(u.tenantId, q);
  }

  @Get('by-supplier')
  bySupplier(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.bySupplier(u.tenantId, q);
  }

  @Get('by-member')
  byMember(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.byMember(u.tenantId, q);
  }

  @Get('accountability')
  accountability(@CurrentUser() u: AuthUser, @Query() q: ReportQueryDto) {
    return this.reports.accountability(u.tenantId, q);
  }
}
