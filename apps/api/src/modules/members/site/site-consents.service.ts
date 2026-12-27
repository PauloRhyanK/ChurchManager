import {
  ConflictException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { MemberConsentPurpose } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MembersConsentsService } from '../members-consents.service';
import { MembersSettingsService } from '../members-settings.service';
import { PURPOSE_LABEL, SITE_ACTOR } from '../members.shared';
import type { ReadySiteIdentity } from './site-identity';
import { assertSelfService } from './site-rules';

/** O que a pessoa pode fazer pelo site em cada finalidade. A ordem é a da tela. */
const RULES = [
  { purpose: MemberConsentPurpose.REGISTRATION, grant: false, revoke: false },
  { purpose: MemberConsentPurpose.COMMUNICATION, grant: true, revoke: true },
  { purpose: MemberConsentPurpose.IMAGE, grant: true, revoke: true },
  { purpose: MemberConsentPurpose.BIOMETRICS, grant: false, revoke: true },
  // Dada junto com a foto do rosto, em Minhas fotos.
  { purpose: MemberConsentPurpose.PHOTO_SEARCH, grant: false, revoke: true },
];
const ruleOf = (purpose: MemberConsentPurpose) => RULES.find((r) => r.purpose === purpose);
const notAllowed = () =>
  new UnprocessableEntityException({ code: 'NOT_ALLOWED', message: 'Para esta finalidade, fale com a secretaria.' });

@Injectable()
export class SiteConsentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly consents: MembersConsentsService,
    private readonly settings: MembersSettingsService,
  ) {}

  async list(who: ReadySiteIdentity) {
    assertSelfService(who.member);
    const tenantId = who.tenant.id;
    const rows = await this.prisma.memberConsent.findMany({
      where: { tenantId, memberId: who.member.id, purpose: { in: RULES.map((r) => r.purpose) } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, purpose: true, termVersion: true, grantedAt: true, revokedAt: true },
    });
    const items = await Promise.all(
      RULES.map(async ({ purpose, grant, revoke }) => {
        const mine = rows.filter((r) => r.purpose === purpose);
        const last = mine.find((r) => !r.revokedAt) ?? mine[0];
        const active = !!last && !last.revokedAt;
        return {
          purpose,
          label: PURPOSE_LABEL[purpose],
          term: await this.settings.currentTerm(tenantId, purpose),
          status: !last ? ('NONE' as const) : active ? ('GRANTED' as const) : ('REVOKED' as const),
          consentId: last?.id ?? null,
          acceptedVersion: last?.termVersion ?? null,
          grantedAt: last?.grantedAt.toISOString() ?? null,
          revokedAt: last?.revokedAt?.toISOString() ?? null,
          canGrant: grant && !active,
          canRevoke: revoke && active,
        };
      }),
    );
    return { items };
  }

  async grant(who: ReadySiteIdentity, dto: { purpose: MemberConsentPurpose; termVersion: string }): Promise<{ id: string }> {
    assertSelfService(who.member);
    if (!ruleOf(dto.purpose)?.grant) throw notAllowed();
    return this.consents.grantByMember(who.tenant.id, who.member.id, dto);
  }

  async revoke(who: ReadySiteIdentity, id: string, reason: string | null) {
    assertSelfService(who.member);
    const consent = await this.prisma.memberConsent.findFirst({
      where: { id, tenantId: who.tenant.id, memberId: who.member.id },
      select: { purpose: true, revokedAt: true },
    });
    if (!consent) throw new NotFoundException('Consentimento não encontrado.');
    if (!ruleOf(consent.purpose)?.revoke) throw notAllowed();
    if (consent.revokedAt) throw new ConflictException({ code: 'ALREADY_REVOKED', message: 'Este consentimento já foi retirado.' });
    // Juntar fichas pode deixar dois vigentes da mesma finalidade: a pessoa pediu para retirar a finalidade.
    const active = await this.prisma.memberConsent.findMany({
      where: { tenantId: who.tenant.id, memberId: who.member.id, purpose: consent.purpose, revokedAt: null, id: { not: id } },
      select: { id: true },
    });
    try {
      for (const consentId of [...active.map((c) => c.id), id]) {
        await this.consents.revokeWithoutUser(who.tenant.id, who.member.id, consentId, {
          reason: reason ?? 'Retirado pela pessoa, no site',
          actorName: SITE_ACTOR.name,
        });
      }
    } catch (e) {
      // Falha ao apagar o dado facial: nada foi gravado, e a pessoa precisa saber disso.
      if (e instanceof HttpException && e.getStatus() < 500) throw e;
      throw new ServiceUnavailableException({
        code: 'NOT_COMPLETED', message: 'Não foi possível concluir a retirada. Tente de novo em instantes.',
      });
    }
    return { id, revoked: true as const };
  }
}
