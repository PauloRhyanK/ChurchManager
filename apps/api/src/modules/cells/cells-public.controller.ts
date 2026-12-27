import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { CellsPublicService } from './cells-public.service';
import { PublicCellsQueryDto } from './dto/cells-extra.dto';

/** Sem JWT. Rate limit: só o throttler `public` (30/min por IP). Contrato em docs/api/cells-public.md. */
@Controller('public/tenants')
@SkipThrottle({ links: true, platform: true })
export class CellsPublicController {
  constructor(private readonly service: CellsPublicService) {}

  @Get(':slug/cells')
  list(@Param('slug') slug: string, @Query() q: PublicCellsQueryDto) {
    return this.service.list(slug, q);
  }

  @Get(':slug/cells/:id')
  get(@Param('slug') slug: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(slug, id);
  }
}
