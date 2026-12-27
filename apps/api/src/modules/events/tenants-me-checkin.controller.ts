import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/auth-user';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import { CheckinService } from './checkin.service';
import { EventRegistrationsService } from './event-registrations.service';
import { CreateEventRegistrationDto } from './dto/create-event-registration.dto';
import { FaceCheckinDto } from './dto/checkin-face.dto';
import { IssueFreeTicketsDto } from './dto/checkin-issue-free-tickets.dto';

@Controller('admin/tenants/me/checkin')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.CHECKIN, PermissionLevel.VIEW)
export class TenantsMeCheckinController {
  constructor(
    private readonly checkin: CheckinService,
    private readonly registrations: EventRegistrationsService,
  ) {}

  @Get('events')
  async listEvents(
    @CurrentUser() user: AuthUser,
    @Query('scope') scope?: string,
  ) {
    const parsed = scope === 'all' ? 'all' : 'today';
    return { items: await this.checkin.listEvents(user.tenantId, parsed) };
  }

  @Get('events/:eventId/ticket-types')
  async listEventTicketTypes(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.checkin.listEventTicketTypes(user.tenantId, eventId);
  }

  @Get('events/:eventId/tickets')
  async listEventTickets(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query('search') search?: string,
  ) {
    return this.checkin.listEventTickets(user.tenantId, eventId, search);
  }

  @Get('events/:eventId/registrations')
  async listEventRegistrations(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.checkin.listEventRegistrations(user.tenantId, eventId);
  }

  @Post('events/:eventId/registrations/:registrationId/checkin')
  @RequirePermission(PermissionModule.CHECKIN, PermissionLevel.EDIT)
  async checkInRegistration(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('registrationId', ParseUUIDPipe) registrationId: string,
  ) {
    return this.checkin.checkInRegistration(user.tenantId, eventId, registrationId, {
      userId: user.userId,
      email: user.email,
    });
  }

  @Post('events/:eventId/face-checkin')
  @RequirePermission(PermissionModule.CHECKIN, PermissionLevel.EDIT)
  async faceCheckin(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: FaceCheckinDto,
  ) {
    return this.checkin.checkInByFace(user.tenantId, eventId, dto, {
      userId: user.userId,
      email: user.email,
    });
  }

  @Get('tickets/lookup')
  async lookup(@CurrentUser() user: AuthUser, @Query('code') code: string) {
    return this.checkin.lookupByCode(user.tenantId, code);
  }

  @Post('tickets/:ticketId/checkin')
  @RequirePermission(PermissionModule.CHECKIN, PermissionLevel.EDIT)
  async doCheckIn(
    @CurrentUser() user: AuthUser,
    @Param('ticketId') ticketId: string,
  ) {
    return this.checkin.checkIn(user.tenantId, ticketId, {
      userId: user.userId,
      email: user.email,
    });
  }

  @Post('tickets/:ticketId/undo')
  @RequirePermission(PermissionModule.CHECKIN, PermissionLevel.EDIT)
  async undoCheckIn(
    @CurrentUser() user: AuthUser,
    @Param('ticketId') ticketId: string,
  ) {
    return this.checkin.undoCheckIn(user.tenantId, ticketId);
  }

  @Post('events/:eventId/registrations')
  @RequirePermission(PermissionModule.CHECKIN, PermissionLevel.EDIT)
  async createRegistration(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreateEventRegistrationDto,
  ) {
    // Painel: sem as regras do site (evento passado/rascunho, janela, preço e
    // login obrigatório); a vaga é reservada como na emissão no local.
    return this.registrations.createForEvent(user.tenantId, eventId, dto, {
      enforcePublicRules: false,
    });
  }

  @Post('events/:eventId/issue-free-tickets')
  @RequirePermission(PermissionModule.CHECKIN, PermissionLevel.EDIT)
  async issueFreeTickets(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: IssueFreeTicketsDto,
  ) {
    return this.checkin.issueFreeTickets(user.tenantId, eventId, dto);
  }
}
