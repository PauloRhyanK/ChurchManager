import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { MediaJobsService } from './media-jobs.service';

/** Resumo da fila de processamento da igreja do usuário. */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
export class MediaJobsController {
  constructor(private readonly jobs: MediaJobsService) {}

  @Get('jobs/summary')
  @RequireMediaAccess({ module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW })
  async summary(
    @CurrentUser() user: AuthUser,
  ): Promise<{ queued: number; running: number; failedLast24h: number; oldestQueuedAt: string | null }> {
    const s = await this.jobs.summary(user.tenantId);
    return {
      queued: s.queued,
      running: s.running,
      failedLast24h: s.failedLast24h,
      oldestQueuedAt: s.oldestQueuedAt?.toISOString() ?? null,
    };
  }
}
