import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import type { MediaApprovalStep } from '@prisma/client';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PrismaService } from '../../../prisma/prisma.service';
import { TenantsService } from '../../tenants/tenants.service';
import { AnnotationsService } from './annotations.service';
import { ApprovalFlowService } from './approval-flow.service';
import { ApprovalLinksService } from './approval-links.service';
import { CreateAnnotationDto, PublicDecisionDto } from './dto/approval.dto';
import {
  type PublicAnnotation,
  PublicApprovalViewService,
  type PublicApprovalView,
  toPublicAnnotation,
  toPublicApprovalView,
} from './public-approval.view';

const WRITES = { public: { limit: 20, ttl: 60_000 } };

/** Página do aprovador externo, sem login: o token do caminho é a única credencial. */
@Controller('public/tenants/:slug/media/approvals/:token')
@SkipThrottle({ links: true, platform: true })
export class PublicApprovalsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly links: ApprovalLinksService,
    private readonly view: PublicApprovalViewService,
    private readonly annotations: AnnotationsService,
    private readonly flow: ApprovalFlowService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Throttle({ public: { limit: 60, ttl: 60_000 } })
  async get(@Param('slug') slug: string, @Param('token') token: string): Promise<PublicApprovalView> {
    const { step } = await this.find(slug, token);
    if (!step.openedAt) {
      await this.prisma.mediaApprovalStep.updateMany({ where: { id: step.id, openedAt: null }, data: { openedAt: new Date() } });
    }
    return toPublicApprovalView(await this.view.load(step));
  }

  @Post('annotations')
  @Header('Cache-Control', 'no-store')
  @Throttle(WRITES)
  async addAnnotation(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Body() dto: CreateAnnotationDto,
  ): Promise<PublicAnnotation> {
    const step = await this.open(slug, token);
    return toPublicAnnotation(await this.annotations.addFromLink(step.id, dto), step.id);
  }

  @Delete('annotations/:id')
  @HttpCode(204)
  @Throttle(WRITES)
  async removeAnnotation(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.annotations.removeFromLink((await this.open(slug, token)).id, id);
  }

  @Post('decision')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle(WRITES)
  async decide(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Body() dto: PublicDecisionDto,
  ): Promise<PublicApprovalView> {
    await this.flow.decideFromLink((await this.open(slug, token)).id, dto);
    const { step } = await this.find(slug, token);
    return toPublicApprovalView(await this.view.load(step));
  }

  private async find(slug: string, token: string) {
    const tenant = await this.tenants.findBySlugOrThrow(slug);
    return this.links.findByToken(tenant.id, token);
  }

  private async open(slug: string, token: string): Promise<MediaApprovalStep> {
    const { step, access } = await this.find(slug, token);
    if (access !== 'OPEN') throw new ConflictException('Esta etapa já foi respondida.');
    return step;
  }
}
