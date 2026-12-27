import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { type Member, type MemberSiteLinkRequest, MemberStatus, Prisma } from '@prisma/client';
import { pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { type Actor, dateOnlyToString, MODULE } from '../members.shared';
import { MembersTimelineService } from '../members-timeline.service';
import type { ApproveLinkDto, ListSiteRequestsQueryDto } from './site.dto';
import { SiteNotifier } from './site-notifier';
import {
  cancelPendingChanges, CLEARED_DECLARATION, emailFilter, isAdult, isUniqueError, lockKey, lockMember, normalizeEmail, normalizeName,
} from './site-rules';

export type CandidateReason = 'CPF' | 'EMAIL' | 'NAME_BIRTH' | 'CHOSEN';
type Compare = 'EQUAL' | 'DIFFERENT' | 'EMPTY';
type Db = Prisma.TransactionClient;

const BLOCKERS = {
  ARCHIVED: 'A ficha está arquivada.',
  DECEASED: 'A ficha é de pessoa falecida.',
  ALREADY_LINKED: 'A ficha já está ligada a uma conta do site.',
  MINOR: 'A ficha é de menor de 18 anos.',
  CPF_DIFFERENT: 'O CPF da ficha é diferente do declarado. Corrija a ficha ou recuse o pedido.',
  BIRTH_DIFFERENT: 'A data de nascimento da ficha é diferente da declarada. Corrija a ficha ou recuse o pedido.',
  CPF_IN_USE: 'O CPF declarado já está em outra ficha.',
} as const;
type BlockerCode = keyof typeof BLOCKERS;

const VERIFIED_LABEL = { IN_PERSON: 'pessoalmente', PHONE: 'pelo telefone da ficha', DOCUMENT: 'por documento' } as const;

const decided = () => new ConflictException({ code: 'ALREADY_DECIDED', message: 'Este pedido já foi decidido.' });
const blocked = (code: BlockerCode) => new ConflictException({ code, message: BLOCKERS[code] });
const compare = (declared: string, current: string | null): Compare => (!current ? 'EMPTY' : current === declared ? 'EQUAL' : 'DIFFERENT');

/** Fila da equipe: confere quem pediu a ligação, aprova, recusa e desliga contas. */
@Injectable()
export class SiteLinkRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly timeline: MembersTimelineService,
    private readonly notifier: SiteNotifier,
  ) {}

  async summary(tenantId: string) {
    const where = { tenantId, status: 'PENDING' as const };
    const [pendingLinks, pendingChanges] = await Promise.all([
      this.prisma.memberSiteLinkRequest.count({ where }),
      this.prisma.memberChangeRequest.count({ where }),
    ]);
    return { pendingLinks, pendingChanges };
  }

  async list(tenantId: string, q: ListSiteRequestsQueryDto) {
    const where: Prisma.MemberSiteLinkRequestWhereInput = {
      tenantId,
      status: q.status ?? 'PENDING',
      ...(q.q ? { declaredName: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.memberSiteLinkRequest.findMany({
        where, orderBy: { createdAt: (q.status ?? 'PENDING') === 'PENDING' ? 'asc' : 'desc' }, ...pageArgs(q),
      }),
      this.prisma.memberSiteLinkRequest.count({ where }),
    ]);
    const ids = rows.map((r) => r.memberId).filter((x): x is string => !!x);
    const members = await this.prisma.member.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, fullName: true } });
    const names = new Map(members.map((m) => [m.id, m.fullName]));
    return toPaged(
      rows.map((r) => ({
        id: r.id,
        status: r.status,
        declaredName: r.declaredName,
        tooManyAttempts: r.tooManyAttempts,
        automatic: r.automatic,
        member: r.memberId && names.has(r.memberId) ? { id: r.memberId, fullName: names.get(r.memberId) as string } : null,
        verifiedBy: r.verifiedBy,
        decisionNote: r.decisionNote,
        createdAt: r.createdAt,
        decidedAt: r.decidedAt,
      })),
      total,
      q,
    );
  }

  /** O declarado ao lado de cada ficha candidata. `memberId` acrescenta a ficha que a equipe escolheu na busca. */
  async detail(tenantId: string, id: string, memberId?: string) {
    const r = await this.find(this.prisma, tenantId, id);
    const base = {
      id: r.id, status: r.status, createdAt: r.createdAt, decidedAt: r.decidedAt, tooManyAttempts: r.tooManyAttempts,
    };
    if (r.status !== 'PENDING') return { ...base, declared: null, candidates: [] };
    const d = declarationOf(r);
    const live = { tenantId, archivedAt: null };
    const [byCpf, byEmail, byBirth, chosen] = await Promise.all([
      this.prisma.member.findMany({ where: { tenantId, cpf: d.cpf } }),
      this.prisma.member.findMany({ where: { ...live, email: emailFilter(d.accountEmail) }, take: 20 }),
      this.prisma.member.findMany({ where: { ...live, birthDate: d.birth }, take: 200 }),
      memberId ? this.prisma.member.findFirst({ where: { id: memberId, tenantId } }) : null,
    ]);
    if (memberId && !chosen) throw new NotFoundException('Pessoa não encontrada.');
    const found = new Map<string, { m: Member; reasons: CandidateReason[] }>();
    const add = (m: Member, reason: CandidateReason) => {
      const cur = found.get(m.id) ?? { m, reasons: [] };
      cur.reasons.push(reason);
      found.set(m.id, cur);
    };
    for (const m of byCpf) add(m, 'CPF');
    for (const m of byEmail) if (normalizeEmail(m.email) === d.accountEmail) add(m, 'EMAIL');
    for (const m of byBirth) if (normalizeName(m.fullName) === normalizeName(d.fullName)) add(m, 'NAME_BIRTH');
    if (chosen && !found.has(chosen.id)) add(chosen, 'CHOSEN');
    const candidates = await Promise.all(
      [...found.values()].map(async ({ m, reasons }) => ({
        reasons,
        member: {
          id: m.id, fullName: m.fullName, socialName: m.socialName, cpf: m.cpf, birthDate: dateOnlyToString(m.birthDate), email: m.email,
          phone: m.phone, status: m.status, registrationNumber: m.registrationNumber,
        },
        compare: {
          name: compare(normalizeName(d.fullName), normalizeName(m.fullName)),
          cpf: compare(d.cpf, m.cpf),
          birthDate: compare(d.birthDate, dateOnlyToString(m.birthDate)),
          email: compare(d.accountEmail, normalizeEmail(m.email) || null),
        },
        blockers: (await this.blockersOf(this.prisma, tenantId, d, m)).map((code) => ({ code, message: BLOCKERS[code] })),
        phoneCheckAllowed: await this.phoneCheckAllowed(this.prisma, tenantId, m),
      })),
    );
    return {
      ...base,
      declared: { fullName: d.fullName, cpf: d.cpf, birthDate: d.birthDate, accountEmail: d.accountEmail },
      candidates,
    };
  }

  async approve(tenantId: string, actor: Actor, id: string, dto: ApproveLinkDto) {
    const seen = await this.find(this.prisma, tenantId, id);
    if (seen.status !== 'PENDING') throw decided();
    try {
      const sent = await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, 'user', tenantId, seen.siteUserId);
        await lockMember(tx, tenantId, dto.memberId);
        const r = await this.find(tx, tenantId, id);
        if (r.status !== 'PENDING') throw decided();
        const d = declarationOf(r);
        const m = await tx.member.findFirst({ where: { id: dto.memberId, tenantId } });
        if (!m) throw new NotFoundException('Pessoa não encontrada.');
        const other = await tx.member.findFirst({ where: { tenantId, legacyUserId: r.siteUserId }, select: { id: true } });
        if (other && other.id !== m.id) {
          throw new ConflictException({ code: 'ACCOUNT_IN_USE', message: 'Esta conta do site já está ligada a outra ficha.' });
        }
        const [blocker] = await this.blockersOf(tx, tenantId, d, m);
        if (blocker) throw blocked(blocker);
        if (dto.verifiedBy === 'PHONE' && !(await this.phoneCheckAllowed(tx, tenantId, m))) {
          throw new UnprocessableEntityException({
            code: 'PHONE_NOT_ALLOWED',
            message: 'O telefone desta ficha não serve de conferência. Confira pessoalmente ou por documento.',
          });
        }
        const claimed = await tx.memberSiteLinkRequest.updateMany({
          where: { id, tenantId, status: 'PENDING' },
          data: {
            ...CLEARED_DECLARATION, status: 'APPROVED', memberId: m.id, verifiedBy: dto.verifiedBy, decisionNote: dto.note ?? null,
            decidedById: actor.id, decidedAt: new Date(),
          },
        });
        if (!claimed.count) throw decided();
        const filled = {
          ...(m.cpf ? {} : { cpf: d.cpf }),
          ...(m.birthDate ? {} : { birthDate: d.birth }),
          ...(m.email?.trim() ? {} : { email: d.accountEmail }),
        };
        const linked = await tx.member.updateMany({
          where: { id: m.id, tenantId, legacyUserId: null },
          data: { ...filled, legacyUserId: r.siteUserId, siteLinkedAt: new Date() },
        });
        if (!linked.count) throw blocked('ALREADY_LINKED');
        await this.timeline.add(tx, tenantId, m.id, actor, {
          kind: 'SITE_LINKED',
          title: 'Conta do site ligada ao cadastro',
          description: `Conferido ${VERIFIED_LABEL[dto.verifiedBy]}.`,
        });
        await this.audit.record(
          {
            tenantId, actor, module: MODULE, entityType: 'Member', entityId: m.id, action: 'APPROVE',
            meta: {
              siteAccount: 'linked', automatic: false, requestId: id, verifiedBy: dto.verifiedBy, note: dto.note ?? null,
              filled: Object.keys(filled),
            },
          },
          tx,
        );
        const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
        return { church: tenant?.name ?? '', account: d.accountEmail, member: m.email };
      });
      void this.notifier.linked(sent.church, sent.account, sent.member);
      return { ok: true };
    } catch (e) {
      if (isUniqueError(e)) throw blocked(JSON.stringify(e.meta?.target ?? '').includes('cpf') ? 'CPF_IN_USE' : 'ALREADY_LINKED');
      throw e;
    }
  }

  async reject(tenantId: string, actor: Actor, id: string, dto: { reason: string }) {
    const sent = await this.prisma.$transaction(async (tx) => {
      const r = await this.find(tx, tenantId, id);
      const { count } = await tx.memberSiteLinkRequest.updateMany({
        where: { id, tenantId, status: 'PENDING' },
        data: {
          ...CLEARED_DECLARATION, status: 'REJECTED', decisionNote: dto.reason, decidedById: actor.id, decidedAt: new Date(),
        },
      });
      if (!count) throw decided();
      await this.audit.record(
        {
          tenantId, actor, module: MODULE, entityType: 'MemberSiteLinkRequest', entityId: id, action: 'UPDATE',
          meta: { rejected: true, reason: dto.reason },
        },
        tx,
      );
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
      return { church: tenant?.name ?? '', account: r.accountEmail };
    });
    void this.notifier.rejected(sent.church, sent.account);
    return { ok: true };
  }

  /** Corta o acesso da conta à ficha na chamada seguinte. */
  async unlink(tenantId: string, actor: Actor, memberId: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockMember(tx, tenantId, memberId);
      const m = await tx.member.findFirst({ where: { id: memberId, tenantId }, select: { id: true, legacyUserId: true } });
      if (!m) throw new NotFoundException('Pessoa não encontrada.');
      if (!m.legacyUserId) throw new ConflictException({ code: 'NOT_LINKED', message: 'Esta ficha não tem conta do site ligada.' });
      await tx.member.update({ where: { id: memberId }, data: { legacyUserId: null, siteLinkedAt: null } });
      await cancelPendingChanges(tx, tenantId, memberId);
      await this.timeline.add(tx, tenantId, memberId, actor, {
        kind: 'SITE_UNLINKED', title: 'Conta do site desligada do cadastro', description: reason,
      });
      await this.audit.record(
        {
          tenantId, actor, module: MODULE, entityType: 'Member', entityId: memberId, action: 'UPDATE',
          meta: { siteAccount: 'unlinked', reason },
        },
        tx,
      );
    });
    return { ok: true };
  }

  private async find(db: Db, tenantId: string, id: string): Promise<MemberSiteLinkRequest> {
    const r = await db.memberSiteLinkRequest.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException('Pedido não encontrado.');
    return r;
  }

  private async blockersOf(db: Db, tenantId: string, d: Declaration, m: Member): Promise<BlockerCode[]> {
    const out: BlockerCode[] = [];
    if (m.archivedAt) out.push('ARCHIVED');
    if (m.status === MemberStatus.DECEASED) out.push('DECEASED');
    if (m.legacyUserId) out.push('ALREADY_LINKED');
    if (m.birthDate && !isAdult(m.birthDate)) out.push('MINOR');
    else if (m.birthDate && m.birthDate.getTime() !== d.birth.getTime()) out.push('BIRTH_DIFFERENT');
    if (m.cpf && m.cpf !== d.cpf) out.push('CPF_DIFFERENT');
    if (!m.cpf && (await db.member.findFirst({ where: { tenantId, cpf: d.cpf }, select: { id: true } }))) out.push('CPF_IN_USE');
    return out.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  }

  /**
   * Ligar para o telefone da ficha só prova algo se a igreja já o tinha: não vale o que veio de um pagador
   * (dados digitados por qualquer pessoa) nem o que foi trocado pelo site.
   */
  private async phoneCheckAllowed(db: Db, tenantId: string, m: Member): Promise<boolean> {
    if (!m.phone) return false;
    const events = await db.memberTimelineEvent.findMany({
      where: { tenantId, memberId: m.id, kind: { in: ['SITE_CONTACT', 'MERGED'] } },
      select: { kind: true, meta: true },
    });
    const meta = (x: Prisma.JsonValue) => (x ?? {}) as Record<string, unknown>;
    if (events.some((e) => e.kind === 'SITE_CONTACT' && meta(e.meta).phone === true)) return false;
    const ids = [m.id, ...events.map((e) => meta(e.meta).mergedFrom).filter((x): x is string => typeof x === 'string')];
    const fromPayer = await db.auditLog.findFirst({
      where: {
        tenantId,
        entityType: 'FinancialPayerProfile',
        AND: [
          { meta: { path: ['createdFromPayer'], equals: true } },
          { OR: ids.map((id) => ({ meta: { path: ['memberId'], equals: id } })) },
        ],
      },
      select: { id: true },
    });
    return !fromPayer;
  }
}

const ORDER = Object.keys(BLOCKERS) as BlockerCode[];

type Declaration = { fullName: string; cpf: string; birth: Date; birthDate: string; accountEmail: string };

function declarationOf(r: MemberSiteLinkRequest): Declaration {
  if (!r.declaredName || !r.declaredCpf || !r.declaredBirth || !r.accountEmail) throw decided();
  return {
    fullName: r.declaredName, cpf: r.declaredCpf, birth: r.declaredBirth, birthDate: dateOnlyToString(r.declaredBirth) as string,
    accountEmail: normalizeEmail(r.accountEmail),
  };
}
