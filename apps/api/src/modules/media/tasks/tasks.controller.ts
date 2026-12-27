import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PageQueryDto } from '../../../common/pagination';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import { BoardQueryDto, CalendarQueryDto, ListTasksQueryDto } from './dto/task-query.dto';
import {
  AddChecklistItemDto,
  AddCommentDto,
  AddTaskAssetsDto,
  CancelTaskDto,
  CreateTaskDto,
  MoveTaskDto,
  PublishTaskDto,
  UpdateChecklistItemDto,
  UpdateTaskDto,
} from './dto/task-write.dto';
import { TaskActivityService } from './task-activity.service';
import { TaskChecklistService } from './task-checklist.service';
import { TaskMaterialsService } from './task-materials.service';
import { TasksReadService } from './tasks-read.service';
import { TasksService } from './tasks.service';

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
    private readonly tasks: TasksService,
    private readonly checklist: TaskChecklistService,
    private readonly materials: TaskMaterialsService,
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

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTaskDto) {
    return this.tasks.create(user, dto);
  }

  // Rotas com `:id`: depois das de segmento fixo.
  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.read.detail(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaskDto) {
    return this.tasks.update(user, id, dto);
  }

  @Post(':id/move')
  move(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveTaskDto) {
    return this.tasks.move(user, id, dto);
  }

  @Post(':id/publish')
  publish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishTaskDto) {
    return this.tasks.publish(user, id, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelTaskDto) {
    return this.tasks.cancel(user, id, dto);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.tasks.reopen(user, id);
  }

  @Get(':id/activity')
  activity(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: PageQueryDto) {
    return this.activities.activity(user, id, query);
  }

  @Post(':id/checklist')
  addChecklistItem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddChecklistItemDto,
  ) {
    return this.checklist.add(user, id, dto);
  }

  @Patch(':id/checklist/:itemId')
  updateChecklistItem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateChecklistItemDto,
  ) {
    return this.checklist.update(user, id, itemId, dto);
  }

  @Delete(':id/checklist/:itemId')
  removeChecklistItem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.checklist.remove(user, id, itemId);
  }

  @Post(':id/assets')
  addAssets(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddTaskAssetsDto,
  ) {
    return this.materials.add(user, id, dto);
  }

  @Delete(':id/assets/:assetId')
  removeAsset(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ) {
    return this.materials.remove(user, id, assetId);
  }

  @Post(':id/comments')
  addComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddCommentDto,
  ) {
    return this.activities.addComment(user, id, dto);
  }

  @Delete(':id/comments/:commentId')
  removeComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.activities.removeComment(user, id, commentId);
  }
}
