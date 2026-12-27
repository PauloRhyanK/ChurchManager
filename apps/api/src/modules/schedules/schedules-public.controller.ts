import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PublicRespondDto } from './dto/schedules-ops.dto';
import { ScalePublicService } from './scale-public.service';

/**
 * Link público de confirmação (sem login). O token identifica um único voluntariado; nada além dele é acessível.
 * Limite de tentativas por IP para dificultar adivinhar tokens.
 */
@Controller('public/schedules/confirm')
@SkipThrottle({ links: true, platform: true })
export class SchedulesPublicController {
  constructor(private readonly publicSvc: ScalePublicService) {}

  @Get(':token')
  @Throttle({ public: { limit: 20, ttl: 60_000 } })
  view(@Param('token') token: string) {
    return this.publicSvc.view(token);
  }

  @Post(':token')
  @Throttle({ public: { limit: 10, ttl: 60_000 } })
  respond(@Param('token') token: string, @Body() dto: PublicRespondDto) {
    return this.publicSvc.respond(token, dto);
  }
}
