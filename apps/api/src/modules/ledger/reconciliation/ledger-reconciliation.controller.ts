import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AcceptSuggestionsDto, CreateFromLineDto, ImportCsvDto, MatchLineDto, WorkspaceQueryDto } from './dto/reconciliation.dto';
import { LedgerReconciliationService } from './ledger-reconciliation.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const EDIT = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.EDIT);

/** Conciliação bancária: importar extrato (OFX ou CSV), casar linhas com lançamentos e acompanhar a diferença. */
@Controller('admin/tenants/me/ledger/reconciliation')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerReconciliationController {
  constructor(private readonly service: LedgerReconciliationService) {}

  @Get('imports') @VIEW()
  imports(@CurrentUser() u: AuthUser, @Query('accountId') accountId?: string) {
    return this.service.listImports(u.tenantId, accountId);
  }

  @Post('imports/ofx') @EDIT() @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  importOfx(
    @CurrentUser() u: AuthUser,
    @Body('accountId', ParseUUIDPipe) accountId: string,
    @UploadedFile() file: { buffer?: Buffer; originalname?: string } | undefined,
  ) {
    return this.service.importOfx(u.tenantId, u.userId, accountId, file);
  }

  @Post('imports/csv') @EDIT() @HttpCode(200)
  importCsv(@CurrentUser() u: AuthUser, @Body() dto: ImportCsvDto) {
    return this.service.importCsv(u.tenantId, u.userId, dto);
  }

  @Delete('imports/:id') @EDIT() @HttpCode(204)
  async removeImport(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.service.removeImport(u.tenantId, u.userId, id);
  }

  @Get('workspace') @VIEW()
  workspace(@CurrentUser() u: AuthUser, @Query() q: WorkspaceQueryDto) {
    return this.service.workspace(u.tenantId, q);
  }

  @Post('lines/accept-suggestions') @EDIT() @HttpCode(200)
  accept(@CurrentUser() u: AuthUser, @Body() dto: AcceptSuggestionsDto) {
    return this.service.acceptSuggestions(u.tenantId, u.userId, dto);
  }

  @Post('lines/:id/match') @EDIT() @HttpCode(200)
  match(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MatchLineDto) {
    return this.service.match(u.tenantId, u.userId, id, dto.entryId);
  }

  @Post('lines/:id/create-entry') @EDIT() @HttpCode(200)
  createEntry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateFromLineDto) {
    return this.service.createEntry(u.tenantId, u.userId, id, dto);
  }

  @Post('lines/:id/ignore') @EDIT() @HttpCode(200)
  ignore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.ignore(u.tenantId, u.userId, id);
  }

  @Post('lines/:id/undo') @EDIT() @HttpCode(200)
  undo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.undo(u.tenantId, u.userId, id);
  }
}
