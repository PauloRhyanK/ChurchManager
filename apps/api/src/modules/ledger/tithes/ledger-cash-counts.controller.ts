import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import {
  CancelCashCountDto,
  ConferCashCountDto,
  CreateCashCountDto,
  ListCashCountsQueryDto,
  PutCashCountLinesDto,
  UpdateCashCountDto,
  WorshipServicesQueryDto,
} from './dto/tithes.dto';
import { LedgerCashCountsService } from './ledger-cash-counts.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const EDIT = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.EDIT);
const ADMIN = () => RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.EDIT);

@Controller('admin/tenants/me/ledger/cash-counts')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerCashCountsController {
  constructor(private readonly counts: LedgerCashCountsService) {}

  @Get() @VIEW()
  list(@CurrentUser() u: AuthUser, @Query() q: ListCashCountsQueryDto) {
    return this.counts.list(u.tenantId, q);
  }

  @Get('worship-services') @VIEW()
  worshipServices(@CurrentUser() u: AuthUser, @Query() q: WorshipServicesQueryDto) {
    return this.counts.worshipServices(u.tenantId, q);
  }

  @Post() @EDIT()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateCashCountDto) {
    return this.counts.create(u.tenantId, u.userId, dto);
  }

  @Get(':id') @VIEW()
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.get(u.tenantId, id);
  }

  @Patch(':id') @EDIT()
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCashCountDto) {
    return this.counts.update(u.tenantId, u.userId, id, dto);
  }

  @Put(':id/lines') @EDIT()
  lines(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PutCashCountLinesDto) {
    return this.counts.putLines(u.tenantId, u.userId, id, dto.lines);
  }

  @Post(':id/confer') @EDIT() @HttpCode(200)
  confer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConferCashCountDto) {
    return this.counts.confer(u.tenantId, u.userId, id, dto);
  }

  @Post(':id/post') @ADMIN() @HttpCode(200)
  post(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.post(u.tenantId, u.userId, id);
  }

  @Post(':id/cancel') @EDIT() @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelCashCountDto) {
    return this.counts.cancel(u.tenantId, u.userId, id, dto.reason, false);
  }

  @Post(':id/cancel-posted') @ADMIN() @HttpCode(200)
  cancelPosted(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelCashCountDto) {
    return this.counts.cancel(u.tenantId, u.userId, id, dto.reason, true);
  }
}
