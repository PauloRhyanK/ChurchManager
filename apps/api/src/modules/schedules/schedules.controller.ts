import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  AssignDto,
  CalendarQueryDto,
  CandidatesQueryDto,
  CreateAreaDto,
  CreateBlockDto,
  CreateEventDto,
  CreateRoleDto,
  DeclineDto,
  EventMinistriesDto,
  GridQueryDto,
  ListEventsQueryDto,
  ListVolunteersQueryDto,
  MinistrySettingsDto,
  NotifyDto,
  RemoveVolunteeringQueryDto,
  ReplaceAvailabilityDto,
  SaveSlotsDto,
  SaveVolunteerDto,
  ScopeQueryDto,
  SettingsDto,
  SourcesQueryDto,
  UpdateAreaDto,
  UpdateEventDto,
  UpdateRoleDto,
} from './dto/schedules.dto';
import { ScaleCatalogService } from './scale-catalog.service';
import { ScaleEventsService } from './scale-events.service';
import { ScaleGridService } from './scale-grid.service';
import { ScaleMineService } from './scale-mine.service';
import { ScaleSettingsService } from './scale-settings.service';
import { ScaleVolunteersService } from './scale-volunteers.service';

const EDIT = () => RequirePermission(PermissionModule.SCHEDULES, PermissionLevel.EDIT);
const uuid = () => new ParseUUIDPipe();

/**
 * Escalas de voluntários. A raiz `admin/tenants/me/schedules` é dos horários de culto (módulo events):
 * aqui só há subcaminhos com nome.
 */
@Controller('admin/tenants/me/schedules')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.SCHEDULES, PermissionLevel.VIEW)
export class SchedulesController {
  constructor(
    private readonly catalog: ScaleCatalogService,
    private readonly volunteers: ScaleVolunteersService,
    private readonly events: ScaleEventsService,
    private readonly grid: ScaleGridService,
    private readonly mine: ScaleMineService,
    private readonly settings: ScaleSettingsService,
  ) {}

  // ----- ministérios, áreas e funções -----
  @Get('ministries')
  ministries(@CurrentUser() u: AuthUser) {
    return this.catalog.ministries(u.tenantId);
  }
  @Post('areas') @EDIT()
  createArea(@CurrentUser() u: AuthUser, @Body() dto: CreateAreaDto) {
    return this.catalog.createArea(u.tenantId, u.userId, dto);
  }
  @Put('areas/:id') @EDIT()
  updateArea(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: UpdateAreaDto) {
    return this.catalog.updateArea(u.tenantId, u.userId, id, dto);
  }
  @Delete('areas/:id') @EDIT()
  deleteArea(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    return this.catalog.deleteArea(u.tenantId, u.userId, id);
  }
  @Post('roles') @EDIT()
  createRole(@CurrentUser() u: AuthUser, @Body() dto: CreateRoleDto) {
    return this.catalog.createRole(u.tenantId, u.userId, dto);
  }
  @Put('roles/:id') @EDIT()
  updateRole(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: UpdateRoleDto) {
    return this.catalog.updateRole(u.tenantId, u.userId, id, dto);
  }
  @Delete('roles/:id') @EDIT()
  deleteRole(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    return this.catalog.deleteRole(u.tenantId, u.userId, id);
  }

  // ----- voluntários -----
  @Get('volunteers')
  listVolunteers(@CurrentUser() u: AuthUser, @Query() q: ListVolunteersQueryDto) {
    return this.volunteers.list(u.tenantId, q);
  }
  @Get('volunteers/:memberId')
  volunteer(@CurrentUser() u: AuthUser, @Param('memberId', uuid()) memberId: string) {
    return this.volunteers.detail(u.tenantId, memberId);
  }
  @Put('volunteers/:memberId') @EDIT()
  saveVolunteer(@CurrentUser() u: AuthUser, @Param('memberId', uuid()) memberId: string, @Body() dto: SaveVolunteerDto) {
    return this.volunteers.save(u.tenantId, u.userId, memberId, dto);
  }
  @Delete('volunteers/:memberId') @EDIT()
  removeVolunteer(@CurrentUser() u: AuthUser, @Param('memberId', uuid()) memberId: string) {
    return this.volunteers.remove(u.tenantId, u.userId, memberId);
  }
  @Post('volunteers/:memberId/blocks') @EDIT()
  addBlock(@CurrentUser() u: AuthUser, @Param('memberId', uuid()) memberId: string, @Body() dto: CreateBlockDto) {
    return this.volunteers.addBlock(u.tenantId, memberId, dto, false);
  }
  @Delete('volunteers/:memberId/blocks/:blockId') @EDIT()
  removeBlock(@CurrentUser() u: AuthUser, @Param('memberId', uuid()) memberId: string, @Param('blockId', uuid()) blockId: string) {
    return this.volunteers.removeBlock(u.tenantId, memberId, blockId);
  }

  // ----- eventos -----
  @Get('events')
  listEvents(@CurrentUser() u: AuthUser, @Query() q: ListEventsQueryDto) {
    return this.events.list(u.tenantId, q);
  }
  @Get('events/calendar')
  calendar(@CurrentUser() u: AuthUser, @Query() q: CalendarQueryDto) {
    return this.events.calendar(u.tenantId, q);
  }
  @Get('events/sources')
  sources(@CurrentUser() u: AuthUser, @Query() q: SourcesQueryDto) {
    return this.events.sources(u.tenantId, q.from);
  }
  @Post('events') @EDIT()
  createEvent(@CurrentUser() u: AuthUser, @Body() dto: CreateEventDto) {
    return this.events.create(u.tenantId, u.userId, dto);
  }
  @Get('events/:id')
  event(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    return this.events.get(u.tenantId, id);
  }
  @Put('events/:id') @EDIT()
  updateEvent(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Query() s: ScopeQueryDto, @Body() dto: UpdateEventDto) {
    return this.events.update(u.tenantId, u.userId, id, dto, s.scope);
  }
  @Delete('events/:id') @EDIT()
  deleteEvent(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Query() s: ScopeQueryDto) {
    return this.events.remove(u.tenantId, u.userId, id, s.scope);
  }
  @Put('events/:id/ministries') @EDIT()
  setMinistries(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Query() s: ScopeQueryDto, @Body() dto: EventMinistriesDto) {
    return this.events.setMinistries(u.tenantId, u.userId, id, dto.ministryIds, s.scope);
  }
  @Put('events/:id/ministries/:ministryId/slots') @EDIT()
  saveSlots(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid()) id: string,
    @Param('ministryId', uuid()) ministryId: string,
    @Query() s: ScopeQueryDto,
    @Body() dto: SaveSlotsDto,
  ) {
    return this.events.saveSlots(u.tenantId, u.userId, id, ministryId, dto, s.scope);
  }

  // ----- montagem da escala -----
  @Get('grid')
  gridView(@CurrentUser() u: AuthUser, @Query() q: GridQueryDto) {
    return this.grid.grid(u.tenantId, q);
  }
  @Get('slots/:slotId/candidates')
  candidates(@CurrentUser() u: AuthUser, @Param('slotId', uuid()) slotId: string, @Query() q: CandidatesQueryDto) {
    return this.grid.candidates(u.tenantId, slotId, q);
  }
  @Post('volunteerings') @EDIT()
  assign(@CurrentUser() u: AuthUser, @Body() dto: AssignDto) {
    return this.grid.assign(u.tenantId, u.userId, dto);
  }
  @Delete('volunteerings/:id') @EDIT()
  removeVolunteering(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Query() q: RemoveVolunteeringQueryDto) {
    return this.grid.remove(u.tenantId, u.userId, id, q.notify ?? false);
  }
  @Post('notify') @EDIT()
  notify(@CurrentUser() u: AuthUser, @Body() dto: NotifyDto) {
    return this.grid.notify(u.tenantId, u.userId, dto);
  }
  @Post('clear') @EDIT()
  clear(@CurrentUser() u: AuthUser, @Body() dto: NotifyDto) {
    return this.grid.clear(u.tenantId, u.userId, dto);
  }

  // ----- minhas escalas (só a própria ficha) -----
  @Get('mine')
  myList(@CurrentUser() u: AuthUser) {
    return this.mine.mine(u.tenantId, u.userId);
  }
  @Post('mine/volunteerings/:id/confirm')
  myConfirm(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    return this.mine.confirm(u.tenantId, u.userId, id);
  }
  @Post('mine/volunteerings/:id/decline')
  myDecline(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: DeclineDto) {
    return this.mine.decline(u.tenantId, u.userId, id, dto);
  }
  @Post('mine/blocks')
  myAddBlock(@CurrentUser() u: AuthUser, @Body() dto: CreateBlockDto) {
    return this.mine.addBlock(u.tenantId, u.userId, dto);
  }
  @Delete('mine/blocks/:blockId')
  myRemoveBlock(@CurrentUser() u: AuthUser, @Param('blockId', uuid()) blockId: string) {
    return this.mine.removeBlock(u.tenantId, u.userId, blockId);
  }
  @Put('mine/availability')
  myAvailability(@CurrentUser() u: AuthUser, @Body() dto: ReplaceAvailabilityDto) {
    return this.mine.saveAvailability(u.tenantId, u.userId, dto.items);
  }

  // ----- configurações -----
  @Get('settings')
  settingsOverview(@CurrentUser() u: AuthUser) {
    return this.settings.overview(u.tenantId);
  }
  // `PUT settings` cai na rota `PUT :id` dos horários de culto (registrada antes); por isso o caminho próprio `settings/church`.
  @Put(['settings/church', 'settings']) @EDIT()
  updateSettings(@CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.settings.updateTenant(u.tenantId, u.userId, dto);
  }
  @Put('settings/ministries/:ministryId') @EDIT()
  updateMinistrySettings(@CurrentUser() u: AuthUser, @Param('ministryId', uuid()) ministryId: string, @Body() dto: MinistrySettingsDto) {
    return this.settings.updateMinistry(u.tenantId, u.userId, ministryId, dto);
  }
}
