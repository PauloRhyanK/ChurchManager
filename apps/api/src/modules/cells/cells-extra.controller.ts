import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { CellsConsolidationService } from './cells-consolidation.service';
import { CellsOfferingService } from './cells-offering.service';
import { CellsPlanningService } from './cells-planning.service';
import { CellsSupervisionService } from './cells-supervision.service';
import {
  CalendarQueryDto,
  ConsolidationNoteDto,
  ConsolidationQueryDto,
  CreateConsolidationDto,
  MoveConsolidationDto,
  MultiplyCellDto,
  PutCellSettingsDto,
  PutRolesDto,
  SaveGoalsDto,
  SavePlanningEventDto,
  SaveRecessDto,
  SupervisionQueryDto,
} from './dto/cells-extra.dto';

const EDIT = () => RequirePermission(PermissionModule.CELLS, PermissionLevel.EDIT);
const uuid = () => new ParseUUIDPipe();

/**
 * Células, Onda 3: planejamento, papéis, submetas, multiplicação, consolidação, supervisão e oferta.
 * Registrado antes do `CellsController`, para `calendar`, `consolidation`… não caírem em `:id`.
 */
@Controller('admin/tenants/me/cells')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.CELLS, PermissionLevel.VIEW)
export class CellsExtraController {
  constructor(
    private readonly planning: CellsPlanningService,
    private readonly consolidation: CellsConsolidationService,
    private readonly supervision: CellsSupervisionService,
    private readonly offering: CellsOfferingService,
  ) {}

  // ----- gerais (antes de `:id`) -----

  @Get('calendar')
  generalCalendar(@CurrentUser() user: AuthUser, @Query() q: CalendarQueryDto) {
    return this.planning.generalCalendar(user, q);
  }

  @Get('recess')
  generalRecesses(@CurrentUser() user: AuthUser) {
    return this.planning.listRecesses(user, null);
  }

  @Post('recess')
  @EDIT()
  createGeneralRecess(@CurrentUser() user: AuthUser, @Body() dto: SaveRecessDto) {
    return this.planning.createRecess(user, null, dto);
  }

  @Delete('recess/:rid')
  @EDIT()
  removeGeneralRecess(@CurrentUser() user: AuthUser, @Param('rid', uuid()) rid: string) {
    return this.planning.removeRecess(user, null, rid);
  }

  @Get('supervision')
  indicators(@CurrentUser() user: AuthUser, @Query() q: SupervisionQueryDto) {
    return this.supervision.indicators(user, q);
  }

  @Get('settings')
  settings(@CurrentUser() user: AuthUser) {
    return this.offering.getSettings(user.tenantId);
  }

  @Get('settings/options')
  settingsOptions(@CurrentUser() user: AuthUser) {
    return this.offering.settingsOptions(user.tenantId);
  }

  @Put('settings')
  @EDIT()
  putSettings(@CurrentUser() user: AuthUser, @Body() dto: PutCellSettingsDto) {
    return this.offering.putSettings(user, dto);
  }

  // ----- consolidação -----

  @Get('consolidation')
  board(@CurrentUser() user: AuthUser, @Query() q: ConsolidationQueryDto) {
    return this.consolidation.board(user, q);
  }

  @Post('consolidation')
  @EDIT()
  createConsolidation(@CurrentUser() user: AuthUser, @Body() dto: CreateConsolidationDto) {
    return this.consolidation.create(user, dto);
  }

  @Get('consolidation/:cid')
  consolidationDetail(@CurrentUser() user: AuthUser, @Param('cid', uuid()) cid: string) {
    return this.consolidation.detail(user, cid);
  }

  @Post('consolidation/:cid/move')
  @EDIT()
  moveConsolidation(@CurrentUser() user: AuthUser, @Param('cid', uuid()) cid: string, @Body() dto: MoveConsolidationDto) {
    return this.consolidation.move(user, cid, dto);
  }

  @Post('consolidation/:cid/notes')
  @EDIT()
  addNote(@CurrentUser() user: AuthUser, @Param('cid', uuid()) cid: string, @Body() dto: ConsolidationNoteDto) {
    return this.consolidation.addNote(user, cid, dto);
  }

  @Delete('consolidation/:cid')
  @EDIT()
  removeConsolidation(@CurrentUser() user: AuthUser, @Param('cid', uuid()) cid: string) {
    return this.consolidation.remove(user, cid);
  }

  // ----- por célula -----

  @Get(':id/calendar')
  calendar(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Query() q: CalendarQueryDto) {
    return this.planning.calendar(user, id, q);
  }

  @Get(':id/planning-events')
  events(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Query() q: CalendarQueryDto) {
    return this.planning.listEvents(user, id, q);
  }

  @Post(':id/planning-events')
  @EDIT()
  createEvent(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Body() dto: SavePlanningEventDto) {
    return this.planning.createEvent(user, id, dto);
  }

  @Patch(':id/planning-events/:eid')
  @EDIT()
  updateEvent(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Param('eid', uuid()) eid: string, @Body() dto: SavePlanningEventDto) {
    return this.planning.updateEvent(user, id, eid, dto);
  }

  @Delete(':id/planning-events/:eid')
  @EDIT()
  removeEvent(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Param('eid', uuid()) eid: string) {
    return this.planning.removeEvent(user, id, eid);
  }

  @Get(':id/recess')
  recesses(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string) {
    return this.planning.listRecesses(user, id);
  }

  @Post(':id/recess')
  @EDIT()
  createRecess(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Body() dto: SaveRecessDto) {
    return this.planning.createRecess(user, id, dto);
  }

  @Delete(':id/recess/:rid')
  @EDIT()
  removeRecess(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Param('rid', uuid()) rid: string) {
    return this.planning.removeRecess(user, id, rid);
  }

  @Get(':id/roles')
  roles(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string) {
    return this.planning.getRoles(user, id);
  }

  @Put(':id/roles')
  @EDIT()
  putRoles(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Body() dto: PutRolesDto) {
    return this.planning.putRoles(user, id, dto);
  }

  @Post(':id/roles/rotate')
  @EDIT()
  rotate(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string) {
    return this.planning.rotateNow(user, id);
  }

  @Get(':id/goals')
  goals(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string) {
    return this.planning.getGoals(user, id);
  }

  @Put(':id/goals')
  @EDIT()
  putGoals(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Body() dto: SaveGoalsDto) {
    return this.planning.putGoals(user, id, dto);
  }

  @Post(':id/multiply')
  @EDIT()
  multiply(@CurrentUser() user: AuthUser, @Param('id', uuid()) id: string, @Body() dto: MultiplyCellDto) {
    return this.planning.multiply(user, id, dto);
  }
}
