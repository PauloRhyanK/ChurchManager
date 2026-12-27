import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { AnnotationsService } from './annotations.service';
import { ApprovalFlowService } from './approval-flow.service';
import { DecisionDto, ResendLinkDto, SkipStepDto } from './dto/approval.dto';

/** Etapas, pendências e comentários já criados. A etapa e o comentário são buscados na igreja do JWT. */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class ApprovalStepsController {
  constructor(
    private readonly flow: ApprovalFlowService,
    private readonly annotations: AnnotationsService,
  ) {}

  @Get('approvals/pending')
  pending(@CurrentUser() user: AuthUser) {
    return this.flow.pending(user);
  }

  @Post('approval-steps/:sid/decision')
  @HttpCode(200)
  decide(@CurrentUser() user: AuthUser, @Param('sid', ParseUUIDPipe) sid: string, @Body() dto: DecisionDto) {
    return this.flow.decideFromPanel(user, sid, dto);
  }

  @Post('approval-steps/:sid/resend')
  @HttpCode(200)
  resend(@CurrentUser() user: AuthUser, @Param('sid', ParseUUIDPipe) sid: string, @Body() dto: ResendLinkDto) {
    return this.flow.resend(user, sid, dto);
  }

  @Post('approval-steps/:sid/skip')
  @HttpCode(200)
  skip(@CurrentUser() user: AuthUser, @Param('sid', ParseUUIDPipe) sid: string, @Body() dto: SkipStepDto) {
    return this.flow.skip(user, sid, dto);
  }

  @Delete('annotations/:id')
  @HttpCode(204)
  removeAnnotation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.annotations.remove(user, id);
  }

  @Post('annotations/:id/resolve')
  @HttpCode(200)
  resolve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.annotations.setResolved(user, id, true);
  }

  @Post('annotations/:id/reopen')
  @HttpCode(200)
  reopen(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.annotations.setResolved(user, id, false);
  }
}
