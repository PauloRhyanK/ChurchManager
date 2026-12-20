import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { PrivateFileUploadInterceptor } from '../../storage/private-file-upload.interceptor';
import {
  BulkPayDto,
  CancelEntryDto,
  CreateEntryDto,
  CreateTransferDto,
  ListEntriesQueryDto,
  PayEntryDto,
  UpdateEntryDto,
  UpdateRecurrenceDto,
} from './dto/ledger.dto';
import { LedgerAttachmentsService } from './ledger-attachments.service';
import { LedgerEntriesService } from './ledger-entries.service';

const VIEW = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.VIEW);
const EDIT = () => RequirePermission(PermissionModule.FINANCIAL, PermissionLevel.EDIT);

@Controller('admin/tenants/me/ledger')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class LedgerEntriesController {
  constructor(
    private readonly entries: LedgerEntriesService,
    private readonly attachments: LedgerAttachmentsService,
  ) {}

  @Get('entries') @VIEW()
  list(@CurrentUser() u: AuthUser, @Query() q: ListEntriesQueryDto) {
    return this.entries.list(u.tenantId, q);
  }
  @Post('entries') @EDIT()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateEntryDto) {
    return this.entries.create(u.tenantId, u.userId, dto);
  }
  @Post('entries/bulk-pay') @EDIT() @HttpCode(200)
  bulkPay(@CurrentUser() u: AuthUser, @Body() dto: BulkPayDto) {
    return this.entries.bulkPay(u.tenantId, u.userId, dto);
  }
  @Get('entries/:id') @VIEW()
  detail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.detail(u.tenantId, id);
  }
  @Patch('entries/:id') @EDIT()
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEntryDto) {
    return this.entries.update(u.tenantId, u.userId, id, dto);
  }
  @Post('entries/:id/pay') @EDIT() @HttpCode(200)
  pay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayEntryDto) {
    return this.entries.pay(u.tenantId, u.userId, id, dto);
  }
  @Post('entries/:id/unpay') @EDIT() @HttpCode(200)
  unpay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.unpay(u.tenantId, u.userId, id);
  }
  @Post('entries/:id/cancel') @EDIT() @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelEntryDto) {
    return this.entries.cancel(u.tenantId, u.userId, id, dto);
  }
  @Post('transfers') @EDIT()
  transfer(@CurrentUser() u: AuthUser, @Body() dto: CreateTransferDto) {
    return this.entries.transfer(u.tenantId, u.userId, dto);
  }

  /* Anexos */
  @Get('entries/:id/attachments') @VIEW()
  async listAttachments(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.entries.get(u.tenantId, id);
    return { items: await this.attachments.list(u.tenantId, id) };
  }
  @Post('entries/:id/attachments') @EDIT()
  @UseInterceptors(PrivateFileUploadInterceptor)
  addAttachment(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer?: Buffer; originalname?: string } | undefined,
  ) {
    return this.attachments.add(u.tenantId, u.userId, id, file);
  }
  @Delete('entries/:id/attachments/:attachmentId') @EDIT() @HttpCode(204)
  async removeAttachment(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    await this.attachments.remove(u.tenantId, u.userId, id, attachmentId);
  }

  /* Recorrências */
  @Get('recurrences') @VIEW()
  async recurrences(@CurrentUser() u: AuthUser) {
    return { items: await this.entries.listRecurrences(u.tenantId) };
  }
  @Patch('recurrences/:id') @EDIT()
  updateRecurrence(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRecurrenceDto) {
    return this.entries.updateRecurrence(u.tenantId, u.userId, id, dto);
  }
  @Post('recurrences/:id/deactivate') @EDIT() @HttpCode(200)
  deactivate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.entries.deactivateRecurrence(u.tenantId, u.userId, id);
  }
}
