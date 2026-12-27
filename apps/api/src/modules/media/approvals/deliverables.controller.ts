import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { DeliverablesService } from './deliverables.service';
import { AnnotationsService } from './annotations.service';
import { ApprovalFlowService } from './approval-flow.service';
import { CreateAnnotationDto, CreateDeliverableDto, SendDeliverableDto, UpdateDeliverableDto, WithdrawDeliverableDto } from './dto/approval.dto';

/** Versões da peça. Toda rota pede só `MEDIA` `VIEW`; quem vê e quem mexe, decide o serviço. */
@Controller('admin/tenants/me/media/tasks/:id/deliverables')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class DeliverablesController {
  constructor(
    private readonly deliverables: DeliverablesService,
    private readonly flow: ApprovalFlowService,
    private readonly annotations: AnnotationsService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.deliverables.list(user, id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateDeliverableDto) {
    return this.deliverables.createDraft(user, id, dto);
  }

  @Patch(':did')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('did', ParseUUIDPipe) did: string,
    @Body() dto: UpdateDeliverableDto,
  ) {
    return this.deliverables.updateDraft(user, id, did, dto);
  }

  @Delete(':did')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('did', ParseUUIDPipe) did: string,
  ): Promise<void> {
    return this.deliverables.removeDraft(user, id, did);
  }

  /** Quem vai aprovar, antes de confirmar o envio. */
  @Get(':did/send-preview')
  preview(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('did', ParseUUIDPipe) did: string,
  ) {
    return this.flow.preview(user, id, did);
  }

  @Post(':did/send')
  @HttpCode(200)
  send(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('did', ParseUUIDPipe) did: string,
    @Body() dto: SendDeliverableDto,
  ) {
    return this.flow.send(user, id, did, dto);
  }

  @Post(':did/withdraw')
  @HttpCode(200)
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('did', ParseUUIDPipe) did: string,
    @Body() dto: WithdrawDeliverableDto,
  ) {
    return this.flow.withdraw(user, id, did, dto);
  }

  @Post(':did/annotations')
  annotate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('did', ParseUUIDPipe) did: string,
    @Body() dto: CreateAnnotationDto,
  ) {
    return this.annotations.addFromPanel(user, id, did, dto);
  }
}
