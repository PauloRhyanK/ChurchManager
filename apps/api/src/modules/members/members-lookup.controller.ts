import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { LookupQueryDto } from './dto/member.dto';
import { MemberLookupGuard } from './members-access';
import { MembersService } from './members.service';

/**
 * Seletor de pessoa para os outros módulos (Financeiro, Escalas, Células).
 * `GET admin/tenants/me/members/lookup?q=texto` ou `?ids=uuid,uuid` → `{ items: [{ id, name, fullName, status, photoUrl }] }`.
 */
@Controller('admin/tenants/me/members/lookup')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MemberLookupGuard)
export class MembersLookupController {
  constructor(private readonly members: MembersService) {}

  @Get()
  lookup(@CurrentUser() user: AuthUser, @Query() q: LookupQueryDto) {
    return this.members.lookup(user.tenantId, q);
  }
}
