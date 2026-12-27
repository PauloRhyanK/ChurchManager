import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PageQueryDto } from '../../../common/pagination';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { BoardQueryDto, CalendarQueryDto, ListTasksQueryDto } from './dto/task-query.dto';
import { TaskActivityService } from './task-activity.service';
import { TasksReadService } from './tasks-read.service';

/**
 * Quadro de demandas. Toda rota, inclusive as de escrita, pede só `MEDIA` `VIEW`: o voluntário trabalha
 * nas próprias demandas com esse nível, e quem decide o resto é o serviço (seção 3.1).
 */
@Controller('admin/tenants/me/media/tasks')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess({ module: PermissionModule.MEDIA, level: PermissionLevel.VIEW })
export class TasksController {
  constructor(
    private readonly read: TasksReadService,
    private readonly activities: TaskActivityService,
  ) {}

  @Get('board')
  board(@CurrentUser() user: AuthUser, @Query() query: BoardQueryDto) {
    return this.read.board(user, query);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListTasksQueryDto) {
    return this.read.list(user, query);
  }

  @Get('calendar')
  calendar(@CurrentUser() user: AuthUser, @Query() query: CalendarQueryDto) {
    return this.read.calendar(user, query);
  }

  // Rotas com `:id`: depois das de segmento fixo.
  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.read.detail(user, id);
  }

  @Get(':id/activity')
  activity(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: PageQueryDto) {
    return this.activities.activity(user, id, query);
  }
}
