import { ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { MemberStatus } from '@prisma/client';
import { normalizeCpf } from '../../../common/cpf';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { MODULE, SITE_ACTOR } from '../members.shared';
import { MembersTimelineService } from '../members-timeline.service';
import { type SiteIdentity, stateError } from './site-identity';
import { SiteNotifier } from './site-notifier';
import {
  autoLinkEnabled, cameFromPayer, CLEARED_DECLARATION, DAY_MS, hashCpf, isActiveMember, isAdult, isUniqueError, lockKey, minorError, normalizeEmail,
  normalizeName, parseBirthDate, type SelfService, selfServiceOf,
} from './site-rules';

const MAX_PER_DAY = 3;
const MAX_PER_30_DAYS = 10;
const MAX_PER_CPF_30_DAYS = 5;

const alreadyLinked = () => new ConflictException({ code: 'ALREADY_LINKED', message: 'Sua conta já está ligada a um cadastro.' });
const requestPending = () => new ConflictException({ code: 'REQUEST_PENDING', message: 'Seu pedido já está em conferência.' });

export type LinkStatus = 'NONE' | 'PENDING' | 'REJECTED' | 'LINKED';
export type MeView = {
  state: SiteIdentity['state'];
  link: { status: LinkStatus; requestedAt: string | null };
  member: { displayName: string; selfService: SelfService } | null;
};

/** Ligação da conta pedida pela própria pessoa (seção 4 da especificação da Área do membro). */
@Injectable()
export class SiteLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly timeline: MembersTimelineService,
    private readonly notifier: SiteNotifier,
  ) {}

  async me(who: SiteIdentity): Promise<MeView> {
    return {
      state: who.state,
      link: await this.linkOf(who),
      member:
        who.state === 'READY' && who.member
          ? {
              displayName: who.member.socialName?.trim() || who.member.fullName,
              selfService: selfServiceOf(who.member.birthDate),
            }
          : null,
    };
  }

  private async linkOf(who: SiteIdentity): Promise<MeView['link']> {
    if (who.state === 'EMAIL_NOT_VERIFIED') return { status: 'NONE', requestedAt: null };
    if (who.state !== 'NO_PROFILE') return { status: 'LINKED', requestedAt: null };
    const last = await this.prisma.memberSiteLinkRequest.findFirst({
      where: { tenantId: who.tenant.id, siteUserId: who.siteUserId },
      orderBy: { createdAt: 'desc' },
      select: { status: true, createdAt: true },
    });
    if (last?.status !== 'PENDING' && last?.status !== 'REJECTED') return { status: 'NONE', requestedAt: null };
    return { status: last.status, requestedAt: last.createdAt.toISOString() };
  }

  /**
   * Liga na hora só com CPF, e-mail confirmado e nascimento iguais aos da ficha, e se ela não nasceu de um pagador. Todo o resto responde
   * `PENDING`, com as mesmas consultas, para a resposta não revelar se o CPF existe.
   */
  async request(who: SiteIdentity, dto: { fullName: string; cpf: string; birthDate: string }): Promise<{ status: 'LINKED' | 'PENDING' }> {
    if (who.state === 'EMAIL_NOT_VERIFIED') throw stateError(who.state);
    if (who.state !== 'NO_PROFILE') throw alreadyLinked();
    const birth = parseBirthDate(dto.birthDate);
    if (!isAdult(birth)) throw minorError();
    const cpf = normalizeCpf(dto.cpf);
    const tenantId = who.tenant.id;
    const cpfHash = hashCpf(tenantId, cpf);
    let linkedEmail: string | null | undefined;
    try {
      linkedEmail = await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, 'user', tenantId, who.siteUserId);
        await lockKey(tx, 'cpf', tenantId, cpfHash);
        const mine = { tenantId, siteUserId: who.siteUserId };
        const since = (days: number) => ({ gte: new Date(Date.now() - days * DAY_MS) });
        if (await tx.member.findFirst({ where: { tenantId, legacyUserId: who.siteUserId }, select: { id: true } })) throw alreadyLinked();
        if (await tx.memberSiteLinkRequest.count({ where: { ...mine, status: 'PENDING' } })) throw requestPending();
        const day = await tx.memberSiteLinkRequest.count({ where: { ...mine, createdAt: since(1) } });
        const month = await tx.memberSiteLinkRequest.count({ where: { ...mine, createdAt: since(30) } });
        if (day >= MAX_PER_DAY || month >= MAX_PER_30_DAYS) {
          throw new HttpException({ code: 'TOO_MANY_REQUESTS', message: 'Muitas tentativas. Tente mais tarde.' }, HttpStatus.TOO_MANY_REQUESTS);
        }
        const tooManyAttempts =
          (await tx.memberSiteLinkRequest.count({ where: { tenantId, cpfHash, createdAt: since(30) } })) >= MAX_PER_CPF_30_DAYS;
        // Conta que já esteve ligada e foi desligada pela equipe só volta pela equipe.
        const wasLinked = (await tx.memberSiteLinkRequest.count({ where: { ...mine, status: 'APPROVED' } })) > 0;
        const m = await tx.member.findFirst({
          where: { tenantId, cpf },
          select: { id: true, fullName: true, email: true, birthDate: true, status: true, archivedAt: true, legacyUserId: true },
        });
        const matches =
          autoLinkEnabled() && !tooManyAttempts && !wasLinked && !!m && isActiveMember(m) && !m.legacyUserId &&
          !!m.birthDate && m.birthDate.getTime() === birth.getTime() && normalizeEmail(m.email) === who.email &&
          !(await cameFromPayer(tx, tenantId, m.id));
        if (m && matches) {
          // Condições repetidas no banco: a ficha pode ter mudado entre a leitura e a gravação.
          const { count } = await tx.member.updateMany({
            where: {
              id: m.id, tenantId, cpf, legacyUserId: null, archivedAt: null, status: { not: MemberStatus.DECEASED },
              email: m.email, birthDate: birth,
            },
            data: { legacyUserId: who.siteUserId, siteLinkedAt: new Date() },
          });
          if (count === 1) {
            const nameDiffers = normalizeName(dto.fullName) !== normalizeName(m.fullName);
            const r = await tx.memberSiteLinkRequest.create({
              data: { ...mine, cpfHash, status: 'APPROVED', automatic: true, memberId: m.id, decidedAt: new Date() },
            });
            await this.timeline.add(tx, tenantId, m.id, SITE_ACTOR, {
              kind: 'SITE_LINKED',
              title: 'Conta do site ligada ao cadastro',
              description: `Ligação automática: CPF, e-mail e nascimento iguais.${nameDiffers ? ' O nome informado é diferente do nome da ficha.' : ''}`,
            });
            await this.audit.record(
              {
                tenantId, actor: SITE_ACTOR, module: MODULE, entityType: 'Member', entityId: m.id, action: 'UPDATE',
                meta: { siteAccount: 'linked', automatic: true, requestId: r.id, nameDiffers },
              },
              tx,
            );
            return m.email;
          }
        }
        await tx.memberSiteLinkRequest.create({
          data: {
            ...mine, cpfHash, tooManyAttempts, accountEmail: who.email, declaredName: dto.fullName, declaredCpf: cpf, declaredBirth: birth,
          },
        });
        return undefined;
      });
    } catch (e) {
      if (isUniqueError(e)) throw JSON.stringify(e.meta?.target ?? '').includes('legacy') ? alreadyLinked() : requestPending();
      throw e;
    }
    if (linkedEmail === undefined) return { status: 'PENDING' };
    void this.notifier.linked(who.tenant.name, who.email, linkedEmail);
    return { status: 'LINKED' };
  }

  async cancel(who: SiteIdentity): Promise<void> {
    if (who.state === 'EMAIL_NOT_VERIFIED') throw stateError(who.state);
    const { count } = await this.prisma.memberSiteLinkRequest.updateMany({
      where: { tenantId: who.tenant.id, siteUserId: who.siteUserId, status: 'PENDING' },
      data: { ...CLEARED_DECLARATION, status: 'CANCELED', decidedAt: new Date() },
    });
    if (!count) throw new NotFoundException('Nenhum pedido em conferência.');
  }
}
