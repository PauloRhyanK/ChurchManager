import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { PrivateFileUploadInterceptor } from '../storage/private-file-upload.interceptor';
import { CellsMeetingsService } from './cells-meetings.service';
import { CellsService } from './cells.service';
import {
  AddParticipantsDto,
  CloseCellDto,
  CreateCellDto,
  LeaveParticipantDto,
  ListCellsQueryDto,
  RangeQueryDto,
  ReplaceLeadersDto,
  SaveMeetingDto,
  UpdateCellDto,
} from './dto/cells.dto';

const EDIT = () => RequirePermission(PermissionModule.CELLS, PermissionLevel.EDIT);

@Controller('admin/tenants/me/cells')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.CELLS, PermissionLevel.VIEW)
export class CellsController {
  constructor(
    private readonly cells: CellsService,
    private readonly meetings: CellsMeetingsService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListCellsQueryDto) {
    return this.cells.list(user, q);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    return this.cells.mine(user);
  }

  @Post()
  @EDIT()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCellDto) {
    return this.cells.create(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.cells.detail(user, id);
  }

  @Patch(':id')
  @EDIT()
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCellDto) {
    return this.cells.update(user, id, dto);
  }

  @Post(':id/close')
  @EDIT()
  close(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseCellDto) {
    return this.cells.setClosed(user, id, true, dto);
  }

  @Post(':id/reopen')
  @EDIT()
  reopen(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.cells.setClosed(user, id, false);
  }

  @Put(':id/leaders')
  @EDIT()
  leaders(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceLeadersDto) {
    return this.cells.replaceLeaders(user, id, dto.items);
  }

  // ----- participantes -----

  @Get(':id/participants')
  participants(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.cells.participants(user, id);
  }

  @Post(':id/participants')
  @EDIT()
  addParticipants(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddParticipantsDto) {
    return this.cells.addParticipants(user, id, dto);
  }

  @Post(':id/participants/:pid/leave')
  @EDIT()
  leave(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('pid', ParseUUIDPipe) pid: string,
    @Body() dto: LeaveParticipantDto,
  ) {
    return this.cells.leaveParticipant(user, id, pid, dto);
  }

  // ----- reuniões e grade -----

  @Get(':id/meeting-form')
  form(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.meetings.form(user, id);
  }

  @Get(':id/meetings')
  listMeetings(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: RangeQueryDto) {
    return this.meetings.list(user, id, q);
  }

  @Post(':id/meetings')
  @EDIT()
  createMeeting(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveMeetingDto) {
    return this.meetings.create(user, id, dto);
  }

  @Get(':id/meetings/:mid')
  getMeeting(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('mid', ParseUUIDPipe) mid: string) {
    return this.meetings.detail(user, id, mid);
  }

  @Put(':id/meetings/:mid')
  @EDIT()
  updateMeeting(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Body() dto: SaveMeetingDto,
  ) {
    return this.meetings.update(user, id, mid, dto);
  }

  @Delete(':id/meetings/:mid')
  @EDIT()
  deleteMeeting(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('mid', ParseUUIDPipe) mid: string) {
    return this.meetings.remove(user, id, mid);
  }

  @Post(':id/meetings/:mid/photo')
  @EDIT()
  @UseInterceptors(PrivateFileUploadInterceptor)
  setPhoto(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mid', ParseUUIDPipe) mid: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.meetings.setPhoto(user, id, mid, file?.buffer);
  }

  @Delete(':id/meetings/:mid/photo')
  @EDIT()
  removePhoto(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('mid', ParseUUIDPipe) mid: string) {
    return this.meetings.removePhoto(user, id, mid);
  }

  @Get(':id/grid')
  grid(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: RangeQueryDto) {
    return this.meetings.grid(user, id, q);
  }
}
