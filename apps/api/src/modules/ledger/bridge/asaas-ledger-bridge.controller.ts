import { BadRequestException, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AsaasLedgerBridgeService } from './asaas-ledger-bridge.service';
import { BackfillQueryDto } from './dto/bridge.dto';

/** Integração Asaas → livro-caixa: situação e reprocessamento do histórico. */
@Controller('admin/tenants/me/ledger/bridge')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class AsaasLedgerBridgeController {
  constructor(private readonly bridge: AsaasLedgerBridgeService) {}

  @Get('status')
  @RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.VIEW)
  status(@CurrentUser() u: AuthUser) {
    return this.bridge.status(u.tenantId);
  }

  @Post('backfill')
  @HttpCode(200)
  @RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.EDIT)
  backfill(@CurrentUser() u: AuthUser, @Query() q: BackfillQueryDto) {
    if (q.from > q.to) throw new BadRequestException('A data inicial deve ser anterior à final.');
    return this.bridge.backfill(u.tenantId, q.from, q.to, { id: u.userId });
  }
}
