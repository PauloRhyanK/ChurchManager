import { Injectable } from '@nestjs/common';
import type { Tenant } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { SiteIdentity } from './site-identity';
import { isActiveMember, normalizeEmail } from './site-rules';

/**
 * Diz qual ficha está ligada à conta do site. Só consulta: quem grava a ligação é o pedido do membro
 * (`SiteLinkService`) ou a equipe (`SiteLinkRequestsService`). E-mail igual não liga ninguém.
 */
@Injectable()
export class SiteIdentityService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(tenant: Tenant, who: { userId: string; email: string; emailVerified: boolean }): Promise<SiteIdentity> {
    const base = { tenant, siteUserId: who.userId, email: normalizeEmail(who.email), member: null };
    if (!who.emailVerified) return { ...base, state: 'EMAIL_NOT_VERIFIED' };
    const row = await this.prisma.member.findFirst({
      where: { tenantId: tenant.id, legacyUserId: who.userId },
      select: {
        id: true, fullName: true, socialName: true, email: true, cpf: true, birthDate: true, photoKey: true,
        status: true, archivedAt: true,
      },
    });
    if (!row) return { ...base, state: 'NO_PROFILE' };
    if (!isActiveMember(row)) return { ...base, state: 'AMBIGUOUS_PROFILE' };
    const { status: _status, archivedAt: _archivedAt, ...member } = row;
    void _status;
    void _archivedAt;
    return { ...base, state: 'READY', member };
  }
}
