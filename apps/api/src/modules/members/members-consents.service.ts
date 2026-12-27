import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { MemberConsentPurpose } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PrivateStorageService } from '../storage/private-storage.service';
import { CreateConsentDto } from './dto/member.dto';
import { Actor, MODULE, PURPOSE_LABEL, SITE_ACTOR, assertAdultForFace, parseDateOnly } from './members.shared';
import { MembersTimelineService, type TimelineActor } from './members-timeline.service';
import { MembersSettingsService } from './members-settings.service';

/** Apaga o que outro módulo guarda por causa de um consentimento. Lançar impede a revogação. */
export type ConsentRevokeHandler = (ctx: {
  tenantId: string;
  memberId: string;
  consentId: string;
  /** Sem `id` quando quem retira é a própria pessoa, pelo site. */
  actor: TimelineActor;
}) => Promise<void>;

@Injectable()
export class MembersConsentsService {
  private readonly logger = new Logger(MembersConsentsService.name);
  private readonly revokeHandlers = new Map<MemberConsentPurpose, ConsentRevokeHandler[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: PrivateStorageService,
    private readonly timeline: MembersTimelineService,
    private readonly settings: MembersSettingsService,
  ) {}

  /** Chamado antes de gravar toda revogação da finalidade, venha do painel ou do site. */
  registerRevokeHandler(purpose: MemberConsentPurpose, handler: ConsentRevokeHandler): void {
    this.revokeHandlers.set(purpose, [...(this.revokeHandlers.get(purpose) ?? []), handler]);
  }

  private async assertMember(tenantId: string, id: string) {
    const m = await this.prisma.member.findFirst({ where: { id, tenantId }, select: { id: true, birthDate: true } });
    if (!m) throw new NotFoundException('Pessoa não encontrada.');
    return m;
  }

  async list(tenantId: string, memberId: string) {
    await this.assertMember(tenantId, memberId);
    const rows = await this.prisma.memberConsent.findMany({
      where: { tenantId, memberId },
      orderBy: { grantedAt: 'desc' },
      select: {
        id: true,
        purpose: true,
        termVersion: true,
        termText: true,
        method: true,
        grantedAt: true,
        collectedBy: true,
        revokedAt: true,
        revokedReason: true,
      },
    });
    return { items: rows.map((r) => ({ ...r, active: !r.revokedAt })) };
  }

  async grant(tenantId: string, actor: Actor, memberId: string, dto: CreateConsentDto) {
    const member = await this.assertMember(tenantId, memberId);
    if (dto.purpose === MemberConsentPurpose.BIOMETRICS) assertAdultForFace(member.birthDate);
    const active = await this.prisma.memberConsent.findFirst({
      where: { tenantId, memberId, purpose: dto.purpose, revokedAt: null },
    });
    if (active) throw new ConflictException('Já existe um consentimento vigente para esta finalidade.');
    const term = await this.settings.currentTerm(tenantId, dto.purpose);
    const id = await this.prisma.$transaction(async (tx) => {
      const user = await tx.adminUser.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
      const c = await tx.memberConsent.create({
        data: {
          tenantId,
          memberId,
          purpose: dto.purpose,
          termVersion: dto.termVersion ?? term.version,
          termText: dto.termText ?? term.text,
          method: dto.method,
          grantedAt: dto.grantedAt ? (parseDateOnly(dto.grantedAt) as Date) : new Date(),
          collectedById: actor.id,
          collectedBy: user?.name || user?.email || null,
        },
      });
      await this.timeline.add(tx, tenantId, memberId, actor, {
        kind: 'CONSENT_GRANTED',
        title: `Consentimento registrado: ${PURPOSE_LABEL[dto.purpose]}`,
      });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'MemberConsent',
          entityId: c.id,
          action: 'CREATE',
          meta: { memberId, purpose: dto.purpose, method: dto.method },
        },
        tx,
      );
      return c.id;
    });
    return { id };
  }

  /** Aceite dado pela própria pessoa, pelo site. Vale só para a versão do termo que ela leu. */
  async grantByMember(
    tenantId: string,
    memberId: string,
    input: { purpose: MemberConsentPurpose; termVersion: string },
  ): Promise<{ id: string }> {
    await this.assertMember(tenantId, memberId);
    const term = await this.settings.currentTerm(tenantId, input.purpose);
    if (term.version !== input.termVersion) {
      throw new ConflictException({ code: 'TERM_CHANGED', message: 'O termo mudou. Leia de novo antes de aceitar.' });
    }
    return this.prisma.$transaction(async (tx) => {
      // Dois cliques ao mesmo tempo não podem gravar dois consentimentos vigentes.
      await tx.$queryRaw`SELECT id FROM members WHERE id = ${memberId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
      const active = await tx.memberConsent.findFirst({
        where: { tenantId, memberId, purpose: input.purpose, revokedAt: null },
        select: { id: true },
      });
      if (active) {
        throw new ConflictException({ code: 'ALREADY_GRANTED', message: 'Já existe um consentimento vigente para esta finalidade.' });
      }
      const c = await tx.memberConsent.create({
        data: {
          tenantId,
          memberId,
          purpose: input.purpose,
          termVersion: term.version,
          termText: term.text,
          method: 'SELF_SERVICE',
          grantedAt: new Date(),
          collectedById: null,
          collectedBy: SITE_ACTOR.name,
        },
      });
      await this.timeline.add(tx, tenantId, memberId, SITE_ACTOR, {
        kind: 'CONSENT_GRANTED',
        title: `Consentimento registrado: ${PURPOSE_LABEL[input.purpose]}`,
      });
      await this.audit.record(
        {
          tenantId,
          actor: SITE_ACTOR,
          module: MODULE,
          entityType: 'MemberConsent',
          entityId: c.id,
          action: 'CREATE',
          meta: { memberId, purpose: input.purpose, method: 'SELF_SERVICE' },
        },
        tx,
      );
      return { id: c.id };
    });
  }

  /** Retirada feita por quem não tem usuário no painel (a própria pessoa). Mesmo caminho de `revoke`. */
  async revokeWithoutUser(
    tenantId: string,
    memberId: string,
    consentId: string,
    input: { reason: string; actorName: string },
  ): Promise<void> {
    await this.revokeAs(tenantId, { name: input.actorName }, memberId, consentId, input.reason);
  }

  async revoke(tenantId: string, actor: Actor, memberId: string, consentId: string, reason: string | null | undefined) {
    return this.revokeAs(tenantId, actor, memberId, consentId, reason);
  }

  private async revokeAs(
    tenantId: string,
    actor: TimelineActor,
    memberId: string,
    consentId: string,
    reason: string | null | undefined,
  ) {
    const consent = await this.prisma.memberConsent.findFirst({ where: { id: consentId, memberId, tenantId } });
    if (!consent) throw new NotFoundException('Consentimento não encontrado.');
    if (consent.revokedAt) throw new ConflictException({ code: 'ALREADY_REVOKED', message: 'Este consentimento já foi revogado.' });

    let faceKeys: string[] = [];
    let hadFace = false;
    if (consent.purpose === MemberConsentPurpose.BIOMETRICS) {
      const profile = await this.prisma.memberFaceProfile.findUnique({
        where: { memberId },
        include: { samples: { select: { photoKey: true } } },
      });
      hadFace = !!profile;
      faceKeys = profile?.samples.map((s) => s.photoKey) ?? [];
      // Quem apaga dado biométrico precisa saber que apagou: falha de storage interrompe a revogação.
      for (const key of faceKeys) await this.storage.deletePrivateObject(key);
    }
    for (const handler of this.revokeHandlers.get(consent.purpose) ?? []) {
      await handler({ tenantId, memberId, consentId, actor });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.memberConsent.update({
        where: { id: consentId },
        data: { revokedAt: new Date(), revokedReason: reason ?? null },
      });
      if (consent.purpose === MemberConsentPurpose.BIOMETRICS && hadFace) {
        await tx.memberFaceProfile.deleteMany({ where: { memberId } });
        await this.timeline.add(tx, tenantId, memberId, actor, {
          kind: 'FACE_REMOVED',
          title: 'Dados faciais apagados',
        });
      }
      await this.timeline.add(tx, tenantId, memberId, actor, {
        kind: 'CONSENT_REVOKED',
        title: `Consentimento revogado: ${PURPOSE_LABEL[consent.purpose]}`,
        description: reason ?? undefined,
      });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: MODULE,
          entityType: 'MemberConsent',
          entityId: consentId,
          action: 'UPDATE',
          meta: { memberId, purpose: consent.purpose, revoked: true, faceDataRemoved: hadFace },
        },
        tx,
      );
    });
    if (faceKeys.length) this.logger.log(`Dados faciais apagados da pessoa ${memberId}`);
    return { id: consentId, revoked: true };
  }
}
