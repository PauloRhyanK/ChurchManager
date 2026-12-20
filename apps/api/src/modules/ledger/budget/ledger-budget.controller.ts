import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import {
  ActualsQueryDto,
  CreateBudgetDto,
  GenerateRemittanceDto,
  ListBudgetsQueryDto,
  PutGridDto,
  PutRemittanceConfigDto,
  RemittanceQueryDto,
  TrackingQueryDto,
  UpdateBudgetDto,
} from './dto/budget.dto';
import { LedgerBudgetService } from './ledger-budget.service';
import { LedgerRemittanceService } from './ledger-remittance.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const EDIT = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.EDIT);
const ADMIN_EDIT = () => RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.EDIT);

/** Orçamento anual e acompanhamento. Ativar é do `FINANCIAL_ADMIN`; o resto, `FINANCIAL`. */
@Controller('admin/tenants/me/ledger')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerBudgetController {
  constructor(
    private readonly budgets: LedgerBudgetService,
    private readonly remittance: LedgerRemittanceService,
  ) {}

  @Get('budgets') @VIEW()
  list(@CurrentUser() u: AuthUser, @Query() q: ListBudgetsQueryDto) {
    return this.budgets.list(u.tenantId, q.year);
  }
  @Post('budgets') @EDIT()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateBudgetDto) {
    return this.budgets.create(u.tenantId, u.userId, dto);
  }
  @Patch('budgets/:id') @EDIT()
  rename(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBudgetDto) {
    return this.budgets.rename(u.tenantId, u.userId, id, dto.name);
  }
  @Delete('budgets/:id') @EDIT() @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.budgets.remove(u.tenantId, u.userId, id);
  }
  @Get('budgets/:id/grid') @VIEW()
  grid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.grid(u.tenantId, id);
  }
  @Put('budgets/:id/grid') @EDIT()
  putGrid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PutGridDto) {
    return this.budgets.putGrid(u.tenantId, u.userId, id, dto);
  }
  @Get('budgets/:id/actuals') @VIEW()
  actuals(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: ActualsQueryDto) {
    return this.budgets.actuals(u.tenantId, id, q.year);
  }
  @Get('budgets/:id/tracking') @VIEW()
  tracking(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: TrackingQueryDto) {
    return this.budgets.tracking(u.tenantId, id, q.costCenterId);
  }
  @Post('budgets/:id/activate') @ADMIN_EDIT() @HttpCode(200)
  activate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.activate(u.tenantId, u.userId, id);
  }
  @Post('budgets/:id/deactivate') @ADMIN_EDIT() @HttpCode(200)
  deactivate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.deactivate(u.tenantId, u.userId, id);
  }

  /* Repasse para a sede */
  @Get('remittance/config') @VIEW()
  config(@CurrentUser() u: AuthUser) {
    return this.remittance.getConfig(u.tenantId);
  }
  @Put('remittance/config') @ADMIN_EDIT()
  putConfig(@CurrentUser() u: AuthUser, @Body() dto: PutRemittanceConfigDto) {
    return this.remittance.putConfig(u.tenantId, u.userId, dto);
  }
  @Get('remittance/report') @VIEW()
  report(@CurrentUser() u: AuthUser, @Query() q: RemittanceQueryDto) {
    return this.remittance.report(u.tenantId, q.month);
  }
  @Post('remittance/generate') @ADMIN_EDIT() @HttpCode(200)
  generate(@CurrentUser() u: AuthUser, @Body() dto: GenerateRemittanceDto) {
    return this.remittance.generate(u.tenantId, u.userId, dto);
  }
}
