import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import {
  BatchStatementsQueryDto,
  ContributionsQueryDto,
  CreateQuickTitheDto,
  ListContributorsQueryDto,
  ListQuickTithesQueryDto,
  StatementQueryDto,
  UndoQuickTitheDto,
} from './dto/tithes.dto';
import { LedgerTithesService } from './ledger-tithes.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const EDIT = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.EDIT);

@Controller('admin/tenants/me/ledger/tithes')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerTithesController {
  constructor(private readonly tithes: LedgerTithesService) {}

  @Get('meta') @VIEW()
  meta(@CurrentUser() u: AuthUser) {
    return this.tithes.meta(u.tenantId);
  }

  @Get('entries') @VIEW()
  listDay(@CurrentUser() u: AuthUser, @Query() q: ListQuickTithesQueryDto) {
    return this.tithes.listDay(u.tenantId, q.date);
  }

  @Post('entries') @EDIT()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateQuickTitheDto) {
    return this.tithes.createQuick(u.tenantId, u.userId, dto);
  }

  @Post('entries/:id/undo') @EDIT() @HttpCode(200)
  undo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UndoQuickTitheDto) {
    return this.tithes.undoQuick(u.tenantId, u.userId, id, dto.reason);
  }

  @Get('members') @VIEW()
  contributors(@CurrentUser() u: AuthUser, @Query() q: ListContributorsQueryDto) {
    return this.tithes.contributors(u.tenantId, q);
  }

  @Get('statements') @VIEW()
  batch(@CurrentUser() u: AuthUser, @Query() q: BatchStatementsQueryDto) {
    return this.tithes.batchStatements(u.tenantId, q);
  }

  @Get('members/:memberId/statement') @VIEW()
  statement(@CurrentUser() u: AuthUser, @Param('memberId', ParseUUIDPipe) memberId: string, @Query() q: StatementQueryDto) {
    return this.tithes.statement(u.tenantId, memberId, q.year);
  }

  /** Para a aba Contribuições da ficha do membro. */
  @Get('members/:memberId/contributions') @VIEW()
  contributions(@CurrentUser() u: AuthUser, @Param('memberId', ParseUUIDPipe) memberId: string, @Query() q: ContributionsQueryDto) {
    return this.tithes.contributions(u.tenantId, memberId, q);
  }
}
