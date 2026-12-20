import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import {
  CreateAccountDto,
  CreateCategoryDto,
  CreateContactDto,
  CreateCostCenterDto,
  ListAccountsQueryDto,
  ListCategoriesQueryDto,
  ListContactsQueryDto,
  ListCostCentersQueryDto,
  PutSettingsDto,
  StatementQueryDto,
  UpdateAccountDto,
  UpdateCategoryDto,
  UpdateContactDto,
  UpdateCostCenterDto,
} from './dto/ledger.dto';
import { LedgerAccountsService } from './ledger-accounts.service';
import { LedgerCatalogService } from './ledger-catalog.service';
import { LedgerCategoriesService } from './ledger-categories.service';
import { LedgerSettingsService } from './ledger-settings.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const EDIT = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.EDIT);
const ADMIN = () => RequirePermission(PermissionModule.FINANCIAL_ADMIN, PermissionLevel.EDIT);

/** Contas, plano de contas, centros de custo, contatos, configurações e seletores. */
@Controller('admin/tenants/me/ledger')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerStructureController {
  constructor(
    private readonly accounts: LedgerAccountsService,
    private readonly categories: LedgerCategoriesService,
    private readonly catalog: LedgerCatalogService,
    private readonly settings: LedgerSettingsService,
  ) {}

  @Get('lookups') @VIEW()
  lookups(@CurrentUser() u: AuthUser) {
    return this.catalog.lookups(u.tenantId);
  }

  /* Contas */
  @Get('accounts') @VIEW()
  listAccounts(@CurrentUser() u: AuthUser, @Query() q: ListAccountsQueryDto) {
    return this.accounts.list(u.tenantId, q.includeArchived);
  }
  @Post('accounts') @ADMIN()
  createAccount(@CurrentUser() u: AuthUser, @Body() dto: CreateAccountDto) {
    return this.accounts.create(u.tenantId, u.userId, dto);
  }
  @Patch('accounts/:id') @ADMIN()
  updateAccount(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAccountDto) {
    return this.accounts.update(u.tenantId, u.userId, id, dto);
  }
  @Post('accounts/:id/archive') @ADMIN()
  archiveAccount(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.setArchived(u.tenantId, u.userId, id, true);
  }
  @Post('accounts/:id/restore') @ADMIN()
  restoreAccount(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.setArchived(u.tenantId, u.userId, id, false);
  }
  @Get('accounts/:id/statement') @VIEW()
  statement(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: StatementQueryDto) {
    return this.accounts.statement(u.tenantId, id, q.from, q.to);
  }

  /* Plano de contas */
  @Get('categories') @VIEW()
  async listCategories(@CurrentUser() u: AuthUser, @Query() q: ListCategoriesQueryDto) {
    return { items: await this.categories.tree(u.tenantId, { kind: q.kind, includeArchived: q.includeArchived }) };
  }
  @Post('categories/apply-default-template') @ADMIN()
  applyTemplate(@CurrentUser() u: AuthUser) {
    return this.categories.applyDefaultTemplate(u.tenantId, u.userId);
  }
  @Post('categories') @ADMIN()
  createCategory(@CurrentUser() u: AuthUser, @Body() dto: CreateCategoryDto) {
    return this.categories.create(u.tenantId, u.userId, dto);
  }
  @Patch('categories/:id') @ADMIN()
  updateCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return this.categories.update(u.tenantId, u.userId, id, dto);
  }
  @Post('categories/:id/archive') @ADMIN()
  archiveCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.categories.setArchived(u.tenantId, u.userId, id, true);
  }
  @Post('categories/:id/restore') @ADMIN()
  restoreCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.categories.setArchived(u.tenantId, u.userId, id, false);
  }

  /* Centros de custo */
  @Get('cost-centers') @VIEW()
  async listCostCenters(@CurrentUser() u: AuthUser, @Query() q: ListCostCentersQueryDto) {
    return { items: await this.catalog.listCostCenters(u.tenantId, !!q.includeArchived) };
  }
  @Post('cost-centers') @ADMIN()
  createCostCenter(@CurrentUser() u: AuthUser, @Body() dto: CreateCostCenterDto) {
    return this.catalog.createCostCenter(u.tenantId, u.userId, dto);
  }
  @Patch('cost-centers/:id') @ADMIN()
  updateCostCenter(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCostCenterDto) {
    return this.catalog.updateCostCenter(u.tenantId, u.userId, id, dto);
  }
  @Post('cost-centers/:id/archive') @ADMIN()
  archiveCostCenter(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.setCostCenterArchived(u.tenantId, u.userId, id, true);
  }
  @Post('cost-centers/:id/restore') @ADMIN()
  restoreCostCenter(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.setCostCenterArchived(u.tenantId, u.userId, id, false);
  }

  /* Fornecedores e favorecidos: quem lança (EDIT) também cadastra um fornecedor na hora. */
  @Get('contacts') @VIEW()
  listContacts(@CurrentUser() u: AuthUser, @Query() q: ListContactsQueryDto) {
    return this.catalog.listContacts(u.tenantId, q);
  }
  @Post('contacts') @EDIT()
  createContact(@CurrentUser() u: AuthUser, @Body() dto: CreateContactDto) {
    return this.catalog.createContact(u.tenantId, u.userId, dto);
  }
  @Patch('contacts/:id') @EDIT()
  updateContact(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContactDto) {
    return this.catalog.updateContact(u.tenantId, u.userId, id, dto);
  }
  @Post('contacts/:id/archive') @ADMIN()
  archiveContact(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.archiveContact(u.tenantId, u.userId, id);
  }

  /* Configurações */
  @Get('settings') @VIEW()
  getSettings(@CurrentUser() u: AuthUser) {
    return this.settings.get(u.tenantId);
  }
  @Put('settings') @ADMIN()
  putSettings(@CurrentUser() u: AuthUser, @Body() dto: PutSettingsDto) {
    return this.settings.put(u.tenantId, u.userId, dto);
  }
}
