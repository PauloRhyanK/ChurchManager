import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { InsightsQueryDto } from './insights-query.dto';
import { MediaInsightsService } from './insights.service';
import { MediaOverviewService } from './overview.service';

const view = (module: PermissionModule) => ({ module, level: PermissionLevel.VIEW });

/** Visão geral (cada um recebe os seus blocos) e indicadores (só a coordenação). Só leitura. */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(view(PermissionModule.MEDIA_ADMIN))
export class MediaInsightsController {
  constructor(
    private readonly overviews: MediaOverviewService,
    private readonly insights: MediaInsightsService,
  ) {}

  @Get('overview')
  @RequireMediaAccess(view(PermissionModule.MEDIA), view(PermissionModule.MEDIA_ADMIN), view(PermissionModule.MEDIA_PHOTOS))
  overview(@CurrentUser() user: AuthUser) {
    return this.overviews.get(user);
  }

  @Get('insights/requests')
  requests(@CurrentUser() user: AuthUser, @Query() query: InsightsQueryDto) {
    return this.insights.requests(user.tenantId, query);
  }

  @Get('insights/tasks')
  tasks(@CurrentUser() user: AuthUser, @Query() query: InsightsQueryDto) {
    return this.insights.tasks(user.tenantId, query);
  }

  @Get('insights/approvals')
  approvals(@CurrentUser() user: AuthUser, @Query() query: InsightsQueryDto) {
    return this.insights.approvals(user.tenantId, query);
  }
}
