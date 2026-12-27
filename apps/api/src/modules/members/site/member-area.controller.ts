import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { ParticipantSecretGuard } from '../../events/participant-secret.guard';
import {
  ContributionsQueryDto, CreateChangeRequestDto, GrantConsentDto, LinkRequestDto, RegistrationsQueryDto, RevokeOwnConsentDto,
  StatementQueryDto, UpdateContactDto,
} from './site.dto';
import { SiteConsentsService } from './site-consents.service';
import { SiteContributionsService } from './site-contributions.service';
import { ReadyMember, type ReadySiteIdentity, type SiteIdentity, SiteIdentityParam } from './site-identity';
import { SiteIdentityGuard } from './site-identity.guard';
import { SiteLinkService } from './site-link.service';
import { SiteProfileService } from './site-profile.service';
import { SiteRegistrationsService } from './site-registrations.service';
import { perPerson } from './site-throttle';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const READ = perPerson(120, MINUTE, 'read');
/** O limite que vale para a ligação é o do banco; este só segura repetição que não chega a gravar pedido. */
const LINK = perPerson(20, HOUR, 'link');
const CONSENTS = perPerson(20, HOUR, 'consents');

/**
 * Área do membro (contrato em `docs/api/member-area-contract.md`). Só o servidor do site chama. Nenhuma rota
 * recebe id de ficha: ela vem sempre da identidade.
 */
@Controller('public/tenants/:slug/member-area/me')
@SkipThrottle({ links: true, platform: true })
@UseGuards(ParticipantSecretGuard, SiteIdentityGuard)
export class MemberAreaController {
  constructor(
    private readonly link: SiteLinkService,
    private readonly profile: SiteProfileService,
    private readonly contributions: SiteContributionsService,
    private readonly registrations: SiteRegistrationsService,
    private readonly consents: SiteConsentsService,
  ) {}

  @Get()
  @Throttle(READ)
  me(@SiteIdentityParam() who: SiteIdentity) {
    return this.link.me(who);
  }

  @Post('link')
  @HttpCode(200)
  @Throttle(LINK)
  requestLink(@SiteIdentityParam() who: SiteIdentity, @Body() dto: LinkRequestDto) {
    return this.link.request(who, dto);
  }

  @Delete('link')
  @HttpCode(204)
  @Throttle(LINK)
  cancelLink(@SiteIdentityParam() who: SiteIdentity) {
    return this.link.cancel(who);
  }

  @Get('profile')
  @Throttle(READ)
  getProfile(@ReadyMember() who: ReadySiteIdentity) {
    return this.profile.profile(who);
  }

  @Patch('contact')
  @Throttle(perPerson(10, HOUR))
  updateContact(@ReadyMember() who: ReadySiteIdentity, @Body() dto: UpdateContactDto) {
    return this.profile.updateContact(who, dto);
  }

  @Post('change-requests')
  @Throttle(perPerson(10, DAY))
  createChange(@ReadyMember() who: ReadySiteIdentity, @Body() dto: CreateChangeRequestDto) {
    return this.profile.createChange(who, dto);
  }

  @Delete('change-requests/:id')
  @HttpCode(204)
  @Throttle(perPerson(30, HOUR))
  cancelChange(@ReadyMember() who: ReadySiteIdentity, @Param('id', ParseUUIDPipe) id: string) {
    return this.profile.cancelChange(who, id);
  }

  @Get('contributions')
  @Throttle(READ)
  listContributions(@ReadyMember() who: ReadySiteIdentity, @Query() q: ContributionsQueryDto) {
    return this.contributions.list(who, q);
  }

  @Get('contributions/statement')
  @Throttle(READ)
  statement(@ReadyMember() who: ReadySiteIdentity, @Query() q: StatementQueryDto) {
    return this.contributions.statement(who, q.year);
  }

  @Get('registrations')
  @Throttle(READ)
  listRegistrations(@SiteIdentityParam() who: SiteIdentity, @Query() q: RegistrationsQueryDto) {
    return this.registrations.list(who, q);
  }

  @Get('consents')
  @Throttle(READ)
  listConsents(@ReadyMember() who: ReadySiteIdentity) {
    return this.consents.list(who);
  }

  @Post('consents')
  @Throttle(CONSENTS)
  grantConsent(@ReadyMember() who: ReadySiteIdentity, @Body() dto: GrantConsentDto) {
    return this.consents.grant(who, dto);
  }

  @Post('consents/:id/revoke')
  @HttpCode(200)
  @Throttle(CONSENTS)
  revokeConsent(@ReadyMember() who: ReadySiteIdentity, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevokeOwnConsentDto) {
    return this.consents.revoke(who, id, dto.reason ?? null);
  }
}
