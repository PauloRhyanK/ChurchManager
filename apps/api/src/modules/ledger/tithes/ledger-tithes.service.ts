import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerEntryKind, LedgerEntrySource, LedgerEntryStatus, Prisma } from '@prisma/client';
import { pageArgs, toPaged, type Paged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { fmtDay, parseDay, todayDay } from '../core/ledger-dates';
import { LedgerEntriesService } from '../core/ledger-entries.service';
import { LedgerSettingsService } from '../core/ledger-settings.service';
import type {
  BatchStatementsQueryDto,
  ContributionsQueryDto,
  CreateQuickTitheDto,
  ListContributorsQueryDto,
} from './dto/tithes.dto';

const TITHE_KEY = 'income.tithes';
const OFFERING_KEY = 'income.offerings';
/** Contribuições da própria pessoa no site, além de dízimos e ofertas. */
const OWN_KEYS = ['income.missions', 'income.campaigns', 'income.donations'];
const EVENTS_KEY = 'income.events';
const MAX_BATCH = 300;

export interface ContributorRow {
  memberId: string;
  name: string;
  totalCents: number;
  count: number;
  lastTitheDate: string | null;
  lastContributionDate: string | null;
  /** Meses distintos com contribuição nos últimos 12 (0 a 12). */
  monthsLast12: number;
}

export interface StatementView {
  year: number;
  church: { name: string; document: string | null; address: string | null; phone: string | null; email: string | null };
  member: { id: string; name: string; cpfMasked: string | null };
  entries: { id: string; date: string; description: string; categoryName: string; paymentMethod: string | null; amountCents: number }[];
  byCategory: { categoryName: string; totalCents: number }[];
  totalCents: number;
  issuedAt: string;
}

export function maskCpf(cpf: string | null | undefined): string | null {
  const d = (cpf ?? '').replace(/\D/g, '');
  return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : null;
}

/** As categorias dadas e todas as que ficam abaixo delas. */
function withChildren(cats: { id: string; parentId: string | null }[], rootIds: Set<string>): string[] {
  const out = new Set(rootIds);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of cats) if (c.parentId && out.has(c.parentId) && !out.has(c.id)) { out.add(c.id); grew = true; }
  }
  return [...out];
}

@Injectable()
export class LedgerTithesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entries: LedgerEntriesService,
    private readonly settings: LedgerSettingsService,
  ) {}

  /* ───────── Categorias de contribuição ───────── */

  /** Categorias de dízimo e de oferta (configuradas ou do modelo padrão) com as subcategorias. */
  async categorySets(tenantId: string): Promise<{ tithe: string[]; all: string[] }> {
    const [cfg, cats] = await Promise.all([
      this.settings.get(tenantId),
      this.prisma.ledgerCategory.findMany({ where: { tenantId }, select: { id: true, parentId: true, systemKey: true } }),
    ]);
    const expand = (rootIds: Set<string>) => withChildren(cats, rootIds);
    const titheRoots = new Set(cats.filter((c) => c.systemKey === TITHE_KEY || c.id === cfg.titheCategoryId).map((c) => c.id));
    const offeringRoots = new Set(cats.filter((c) => c.systemKey === OFFERING_KEY || c.id === cfg.offeringCategoryId).map((c) => c.id));
    const tithe = expand(titheRoots);
    return { tithe, all: expand(new Set([...titheRoots, ...offeringRoots])) };
  }

  private async setup(tenantId: string) {
    const [cfg, sets] = await Promise.all([this.settings.get(tenantId), this.categorySets(tenantId)]);
    return { cfg, sets };
  }

  async branches(tenantId: string) {
    const rows = await this.prisma.churchBranch.findMany({
      where: { tenantId, active: true },
      orderBy: [{ isHeadquarters: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, isHeadquarters: true },
    });
    return { items: rows };
  }

  /** Dados de apoio da tela: categorias de dízimo/oferta, filiais. */
  async meta(tenantId: string) {
    const [cfg, branches] = await Promise.all([this.settings.get(tenantId), this.branches(tenantId)]);
    const cats = await this.prisma.ledgerCategory.findMany({
      where: { tenantId, systemKey: { in: [TITHE_KEY, OFFERING_KEY] } },
      select: { id: true, systemKey: true },
    });
    const tithe = cfg.titheCategoryId ?? cats.find((c) => c.systemKey === TITHE_KEY)?.id ?? null;
    const offering = cfg.offeringCategoryId ?? cats.find((c) => c.systemKey === OFFERING_KEY)?.id ?? null;
    return { titheCategoryId: tithe, offeringCategoryId: offering, branches: branches.items };
  }

  /* ───────── Lançamento rápido ───────── */

  async createQuick(tenantId: string, actorId: string, dto: CreateQuickTitheDto) {
    let memberName: string | null = null;
    if (dto.memberId) {
      const m = await this.prisma.member.findFirst({ where: { id: dto.memberId, tenantId }, select: { fullName: true, socialName: true } });
      if (!m) throw new BadRequestException('Membro não encontrado.');
      memberName = m.socialName?.trim() || m.fullName;
    }
    const cat = await this.prisma.ledgerCategory.findFirst({ where: { id: dto.categoryId, tenantId }, select: { name: true, kind: true } });
    if (!cat) throw new BadRequestException('Categoria não encontrada.');
    if (cat.kind !== 'INCOME') throw new BadRequestException('Escolha uma categoria de receita.');
    const res = await this.entries.createSystemEntry(
      tenantId,
      {
        kind: LedgerEntryKind.INCOME,
        source: LedgerEntrySource.TITHE,
        sourceRef: `quick:${randomUUID()}`,
        description: memberName ? `${cat.name} — ${memberName}` : `${cat.name} (sem identificação)`,
        amountCents: dto.amountCents,
        competenceDate: dto.date,
        accountId: dto.accountId,
        categoryId: dto.categoryId,
        paymentMethod: dto.paymentMethod,
        memberId: dto.memberId ?? null,
        branchId: dto.branchId ?? null,
        notes: dto.notes ?? null,
        paid: { paidAt: dto.date, paymentMethod: dto.paymentMethod },
      },
      { id: actorId },
    );
    return this.quickRow(tenantId, res.id);
  }

  private async quickRow(tenantId: string, id: string) {
    const [row] = await this.quickRows(tenantId, { id });
    return row;
  }

  private async quickRows(tenantId: string, where: Prisma.LedgerEntryWhereInput) {
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { tenantId, source: LedgerEntrySource.TITHE, ...where },
      orderBy: { createdAt: 'desc' },
      include: { account: { select: { name: true } }, category: { select: { name: true } } },
    });
    const ids = [...new Set(rows.map((r) => r.memberId).filter((x): x is string => !!x))];
    const members = ids.length ? await this.prisma.member.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, fullName: true, socialName: true } }) : [];
    const names = new Map(members.map((m) => [m.id, m.socialName?.trim() || m.fullName]));
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      date: fmtDay(r.competenceDate) as string,
      description: r.description,
      amountCents: r.amountCents,
      categoryId: r.categoryId,
      categoryName: r.category?.name ?? null,
      paymentMethod: r.paymentMethod,
      accountId: r.accountId,
      accountName: r.account.name,
      memberId: r.memberId,
      memberName: r.memberId ? (names.get(r.memberId) ?? null) : null,
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Lançamentos rápidos do dia (competência) com o total dos que continuam valendo. */
  async listDay(tenantId: string, date?: string) {
    const day = date ?? fmtDay(todayDay());
    const items = await this.quickRows(tenantId, { competenceDate: parseDay(day as string) });
    const active = items.filter((i) => i.status !== LedgerEntryStatus.CANCELED);
    return { date: day, items, count: active.length, totalCents: active.reduce((s, i) => s + i.amountCents, 0) };
  }

  async undoQuick(tenantId: string, actorId: string, id: string, reason?: string) {
    const e = await this.prisma.ledgerEntry.findFirst({ where: { id, tenantId, source: LedgerEntrySource.TITHE }, select: { id: true } });
    if (!e) throw new NotFoundException('Lançamento rápido não encontrado.');
    await this.entries.cancel(tenantId, actorId, id, { reason: reason || 'Lançamento rápido desfeito' } as never);
    return this.quickRow(tenantId, id);
  }

  /* ───────── Contribuintes ───────── */

  private contributionWhere(tenantId: string, categoryIds: string[], extra: Prisma.LedgerEntryWhereInput = {}): Prisma.LedgerEntryWhereInput {
    return {
      tenantId,
      kind: LedgerEntryKind.INCOME,
      status: LedgerEntryStatus.PAID,
      memberId: { not: null },
      categoryId: { in: categoryIds },
      ...extra,
    };
  }

  private async memberIdFilter(tenantId: string, q: { branchId?: string; q?: string }): Promise<string[] | null> {
    if (!q.branchId && !q.q) return null;
    const rows = await this.prisma.member.findMany({
      where: {
        tenantId,
        ...(q.branchId ? { branchId: q.branchId } : {}),
        ...(q.q ? { OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { socialName: { contains: q.q, mode: 'insensitive' } }] } : {}),
      },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async contributors(tenantId: string, q: ListContributorsQueryDto): Promise<Paged<ContributorRow> & { summary: { totalCents: number; contributors: number } }> {
    const { sets } = await this.setup(tenantId);
    if (!sets.all.length) return { ...toPaged([], 0, q), summary: { totalCents: 0, contributors: 0 } };
    const restrict = await this.memberIdFilter(tenantId, q);
    const dateWhere: Prisma.LedgerEntryWhereInput = {
      ...(q.from || q.to ? { competenceDate: { ...(q.from ? { gte: parseDay(q.from) } : {}), ...(q.to ? { lte: parseDay(q.to) } : {}) } } : {}),
      ...(restrict ? { memberId: { in: restrict } } : {}),
    };
    const groups = await this.prisma.ledgerEntry.groupBy({
      by: ['memberId'],
      where: this.contributionWhere(tenantId, sets.all, { ...dateWhere, memberId: restrict ? { in: restrict } : { not: null } }),
      _sum: { amountCents: true },
      _count: { _all: true },
      _max: { competenceDate: true },
    });
    groups.sort((a, b) => (b._sum.amountCents ?? 0) - (a._sum.amountCents ?? 0));
    const total = groups.length;
    const grand = groups.reduce((s, g) => s + (g._sum.amountCents ?? 0), 0);
    const { skip, take } = pageArgs(q);
    const pageGroups = groups.slice(skip, skip + take);
    const ids = pageGroups.map((g) => g.memberId as string);
    const items = await this.decorateContributors(tenantId, sets, pageGroups.map((g) => ({
      memberId: g.memberId as string,
      totalCents: g._sum.amountCents ?? 0,
      count: g._count._all,
      last: fmtDay(g._max.competenceDate),
    })), ids);
    return { ...toPaged(items, total, q), summary: { totalCents: grand, contributors: total } };
  }

  private async decorateContributors(
    tenantId: string,
    sets: { tithe: string[]; all: string[] },
    base: { memberId: string; totalCents: number; count: number; last: string | null }[],
    ids: string[],
  ): Promise<ContributorRow[]> {
    if (!ids.length) return [];
    const since = new Date(todayDay());
    since.setUTCMonth(since.getUTCMonth() - 11, 1);
    const [members, lastTithes, recent] = await Promise.all([
      this.prisma.member.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, fullName: true, socialName: true } }),
      this.prisma.ledgerEntry.groupBy({
        by: ['memberId'],
        where: this.contributionWhere(tenantId, sets.tithe, { memberId: { in: ids } }),
        _max: { competenceDate: true },
      }),
      this.prisma.ledgerEntry.findMany({
        where: this.contributionWhere(tenantId, sets.all, { memberId: { in: ids }, competenceDate: { gte: since } }),
        select: { memberId: true, competenceDate: true },
      }),
    ]);
    const names = new Map(members.map((m) => [m.id, m.socialName?.trim() || m.fullName]));
    const lastTithe = new Map(lastTithes.map((l) => [l.memberId as string, fmtDay(l._max.competenceDate)]));
    const months = new Map<string, Set<string>>();
    for (const r of recent) {
      const set = months.get(r.memberId as string) ?? new Set<string>();
      set.add((fmtDay(r.competenceDate) as string).slice(0, 7));
      months.set(r.memberId as string, set);
    }
    return base.map((b) => ({
      memberId: b.memberId,
      name: names.get(b.memberId) ?? 'Pessoa removida',
      totalCents: b.totalCents,
      count: b.count,
      lastTitheDate: lastTithe.get(b.memberId) ?? null,
      lastContributionDate: b.last,
      monthsLast12: months.get(b.memberId)?.size ?? 0,
    }));
  }

  /* ───────── Informe anual ───────── */

  async statement(tenantId: string, memberId: string, year: number): Promise<StatementView> {
    const [s] = await this.buildStatements(tenantId, year, [memberId]);
    if (!s) throw new NotFoundException('Pessoa não encontrada.');
    return s;
  }

  async batchStatements(tenantId: string, q: BatchStatementsQueryDto): Promise<{ year: number; items: StatementView[]; truncated: boolean }> {
    const { sets } = await this.setup(tenantId);
    let ids: string[];
    if (q.memberIds) {
      ids = [...new Set(q.memberIds.split(',').map((s) => s.trim()).filter(Boolean))];
      if (ids.some((i) => !/^[0-9a-f-]{36}$/i.test(i))) throw new BadRequestException('Lista de pessoas inválida.');
    } else {
      const restrict = await this.memberIdFilter(tenantId, q);
      const from = q.from ?? `${q.year}-01-01`;
      const to = q.to ?? `${q.year}-12-31`;
      const groups = await this.prisma.ledgerEntry.groupBy({
        by: ['memberId'],
        where: this.contributionWhere(tenantId, sets.all, {
          competenceDate: { gte: parseDay(from), lte: parseDay(to) },
          memberId: restrict ? { in: restrict } : { not: null },
        }),
      });
      ids = groups.map((g) => g.memberId as string);
    }
    const truncated = ids.length > MAX_BATCH;
    const items = await this.buildStatements(tenantId, q.year, ids.slice(0, MAX_BATCH));
    return { year: q.year, items, truncated };
  }

  private async buildStatements(tenantId: string, year: number, memberIds: string[]): Promise<StatementView[]> {
    if (!memberIds.length) return [];
    const { sets } = await this.setup(tenantId);
    const [tenant, cfg, members, rows] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.churchConfig.findUnique({ where: { tenantId }, select: { holderDocument: true, address: true, phone: true, email: true } }),
      this.prisma.member.findMany({ where: { tenantId, id: { in: memberIds } }, select: { id: true, fullName: true, socialName: true, cpf: true } }),
      this.prisma.ledgerEntry.findMany({
        where: this.contributionWhere(tenantId, sets.all, {
          memberId: { in: memberIds },
          competenceDate: { gte: parseDay(`${year}-01-01`), lte: parseDay(`${year}-12-31`) },
        }),
        orderBy: [{ competenceDate: 'asc' }, { createdAt: 'asc' }],
        include: { category: { select: { name: true } } },
      }),
    ]);
    const church = {
      name: tenant?.name ?? '',
      document: cfg?.holderDocument ?? null,
      address: cfg?.address ?? null,
      phone: cfg?.phone ?? null,
      email: cfg?.email ?? null,
    };
    const byMember = new Map<string, typeof rows>();
    for (const r of rows) byMember.set(r.memberId as string, [...(byMember.get(r.memberId as string) ?? []), r]);
    const issuedAt = new Date().toISOString();
    return members
      .map((m) => {
        const list = byMember.get(m.id) ?? [];
        const cat = new Map<string, number>();
        for (const r of list) cat.set(r.category?.name ?? 'Sem categoria', (cat.get(r.category?.name ?? 'Sem categoria') ?? 0) + r.amountCents);
        return {
          year,
          church,
          member: { id: m.id, name: m.socialName?.trim() || m.fullName, cpfMasked: maskCpf(m.cpf) },
          entries: list.map((r) => ({
            id: r.id,
            date: fmtDay(r.competenceDate) as string,
            description: r.description,
            categoryName: r.category?.name ?? 'Sem categoria',
            paymentMethod: r.paymentMethod,
            amountCents: r.amountCents,
          })),
          byCategory: [...cat.entries()].map(([categoryName, totalCents]) => ({ categoryName, totalCents })),
          totalCents: list.reduce((s, r) => s + r.amountCents, 0),
          issuedAt,
        } satisfies StatementView;
      })
      .sort((a, b) => a.member.name.localeCompare(b.member.name, 'pt-BR'));
  }

  /* ───────── Para a ficha do membro ───────── */

  async contributions(tenantId: string, memberId: string, q: ContributionsQueryDto) {
    const member = await this.prisma.member.findFirst({ where: { id: memberId, tenantId }, select: { id: true } });
    if (!member) throw new NotFoundException('Pessoa não encontrada.');
    const { sets } = await this.setup(tenantId);
    const where = this.contributionWhere(tenantId, sets.all, { memberId });
    const year = Number(fmtDay(todayDay())?.slice(0, 4));
    const yearSum = async (y: number) => {
      const agg = await this.prisma.ledgerEntry.aggregate({
        where: { ...where, competenceDate: { gte: parseDay(`${y}-01-01`), lte: parseDay(`${y}-12-31`) } },
        _sum: { amountCents: true },
        _count: { _all: true },
      });
      return { year: y, totalCents: agg._sum.amountCents ?? 0, count: agg._count._all };
    };
    const [total, rows, currentYear, previousYear] = await Promise.all([
      this.prisma.ledgerEntry.count({ where }),
      this.prisma.ledgerEntry.findMany({
        where,
        orderBy: [{ competenceDate: 'desc' }, { createdAt: 'desc' }],
        ...pageArgs(q),
        include: { category: { select: { name: true } }, account: { select: { name: true } } },
      }),
      yearSum(year),
      yearSum(year - 1),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      date: fmtDay(r.competenceDate) as string,
      description: r.description,
      categoryName: r.category?.name ?? null,
      paymentMethod: r.paymentMethod,
      accountName: r.account.name,
      amountCents: r.amountCents,
      source: r.source,
    }));
    return { ...toPaged(items, total, q), totals: { currentYear, previousYear } };
  }

  /**
   * Contribuições que a própria pessoa vê no site: dízimos, ofertas, missões, campanhas, doações e cotas,
   * sem eventos e sem o que foi estornado. Inclui o que veio do Asaas por um pagador ligado à ficha e ainda
   * não tem ficha no lançamento. Lançamento já atribuído a outra ficha não entra.
   */
  async ownContributions(tenantId: string, memberId: string) {
    const [cfg, cats, payments] = await Promise.all([
      this.settings.get(tenantId),
      this.prisma.ledgerCategory.findMany({ where: { tenantId }, select: { id: true, parentId: true, systemKey: true } }),
      this.prisma.financialTransaction.findMany({
        where: { tenantId, asaasPaymentId: { not: null }, payer: { memberId, tenantId } },
        select: { asaasPaymentId: true },
      }),
    ]);
    const configured = [cfg.titheCategoryId, cfg.offeringCategoryId, cfg.cotasCategoryId];
    const keys = [TITHE_KEY, OFFERING_KEY, ...OWN_KEYS];
    const roots = cats.filter((c) => (c.systemKey && keys.includes(c.systemKey)) || configured.includes(c.id));
    const events = new Set(
      withChildren(cats, new Set(cats.filter((c) => c.systemKey === EVENTS_KEY || c.id === cfg.eventsCategoryId).map((c) => c.id))),
    );
    const categoryIds = withChildren(cats, new Set(roots.map((c) => c.id))).filter((id) => !events.has(id));
    const refs = [...new Set(payments.map((p) => p.asaasPaymentId as string))];
    const rows = await this.prisma.ledgerEntry.findMany({
      where: {
        tenantId,
        kind: LedgerEntryKind.INCOME,
        status: LedgerEntryStatus.PAID,
        source: { not: LedgerEntrySource.EVENT },
        categoryId: { in: categoryIds },
        OR: [{ memberId }, { memberId: null, source: LedgerEntrySource.ASAAS, sourceRef: { in: refs } }],
      },
      orderBy: [{ competenceDate: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true, competenceDate: true, amountCents: true, paymentMethod: true, source: true, sourceRef: true,
        category: { select: { name: true } },
      },
    });
    const refundRefs = rows.filter((r) => r.source === LedgerEntrySource.ASAAS && r.sourceRef).map((r) => `${r.sourceRef}:refund`);
    const refunds = refundRefs.length
      ? await this.prisma.ledgerEntry.findMany({
          where: {
            tenantId, source: LedgerEntrySource.ASAAS, sourceRef: { in: refundRefs }, status: { not: LedgerEntryStatus.CANCELED },
          },
          select: { sourceRef: true },
        })
      : [];
    const refunded = new Set(refunds.map((r) => r.sourceRef));
    return rows
      .filter((r) => r.source !== LedgerEntrySource.ASAAS || !refunded.has(`${r.sourceRef}:refund`))
      .map((r) => ({
        id: r.id,
        date: fmtDay(r.competenceDate) as string,
        categoryName: r.category?.name ?? 'Sem categoria',
        paymentMethod: r.paymentMethod,
        amountCents: r.amountCents,
      }));
  }
}
