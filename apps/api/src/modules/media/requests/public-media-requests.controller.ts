import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { TenantsService } from '../../tenants/tenants.service';
import { BriefingUploadDto, FormTokenDto, MessageDto, SubmitBriefingDto } from './media-requests.dto';
import { type BriefingFormDto, PublicBriefingService } from './public-briefing.service';
import { RequestTrackingService, type TrackingDto } from './request-tracking.service';

/**
 * Formulário público de briefing, sem login. Igreja pelo `slug`; `formToken` sempre no corpo.
 * Limite por IP: só o throttler `public` (30 por minuto); o envio do pedido, 3 por minuto (D2).
 * Acompanhamento: `requests/:token` (token no caminho, nunca na query), no limite padrão de 30.
 */
@Controller('public/tenants/:slug/media')
@SkipThrottle({ links: true, platform: true })
export class PublicMediaRequestsController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly briefing: PublicBriefingService,
    private readonly tracking: RequestTrackingService,
  ) {}

  /** A resposta leva um `formToken` novo: não pode ficar em cache compartilhado. */
  @Get('briefing')
  @Header('Cache-Control', 'no-store')
  async getBriefing(@Param('slug') slug: string): Promise<BriefingFormDto> {
    return this.briefing.getForm(await this.tenants.findBySlugOrThrow(slug));
  }

  @Post('briefing/uploads')
  async beginUpload(@Param('slug') slug: string, @Body() dto: BriefingUploadDto) {
    return this.briefing.beginUpload(await this.tenants.findBySlugOrThrow(slug), dto);
  }

  @Post('briefing/uploads/:assetId/complete')
  async completeUpload(
    @Param('slug') slug: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: FormTokenDto,
  ) {
    return this.briefing.completeUpload(await this.tenants.findBySlugOrThrow(slug), assetId, dto);
  }

  @Post('briefing')
  @HttpCode(201)
  @Throttle({ public: { limit: 3, ttl: 60_000 } })
  async submitBriefing(@Param('slug') slug: string, @Body() dto: SubmitBriefingDto) {
    return this.briefing.submit(await this.tenants.findBySlugOrThrow(slug), dto);
  }

  /** O pedido mostra conversa e situação: não pode ficar em cache compartilhado. */
  @Get('requests/:token')
  @Header('Cache-Control', 'no-store')
  async getTracking(@Param('slug') slug: string, @Param('token') token: string): Promise<TrackingDto> {
    return this.tracking.getByToken(await this.tenants.findBySlugOrThrow(slug), token);
  }

  @Post('requests/:token/messages')
  @Header('Cache-Control', 'no-store')
  async postMessage(
    @Param('slug') slug: string,
    @Param('token') token: string,
    @Body() dto: MessageDto,
  ): Promise<TrackingDto> {
    return this.tracking.postMessage(await this.tenants.findBySlugOrThrow(slug), token, dto);
  }

  @Post('requests/:token/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async cancel(@Param('slug') slug: string, @Param('token') token: string): Promise<TrackingDto> {
    return this.tracking.cancel(await this.tenants.findBySlugOrThrow(slug), token);
  }
}
