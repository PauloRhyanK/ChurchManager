import { BadRequestException, Injectable } from '@nestjs/common';
import { LedgerCategoryKind, LedgerEntryKind, LedgerEntryStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { LedgerAccountsService } from '../core/ledger-accounts.service';
import { LedgerCategoriesService, type CategoryNode } from '../core/ledger-categories.service';
import { addDays, fmtDay, parseDay, todayDay } from '../core/ledger-dates';
import type { ReportBasis, ReportQueryDto } from './ledger-reports.dto';

const MAX_MONTHS = 36;
const num = (v: unknown) => Number(v ?? 0);

interface Filter {
  from: string;
  to: string;
  branchId?: string;
  accountId?: string;
  costCenterId?: string;
  basis: ReportBasis;
}

/** Colunas do lançamento conforme a base: caixa = pago; competência = nominal, sem cancelados. */
function basisSql(basis: ReportBasis) {
  return basis === 'competence'
    ? { date: Prisma.raw('e.competence_date'), amt: Prisma.raw('e.amount_cents'), status: Prisma.raw(`e.status <> 'CANCELED'`) }
    : { date: Prisma.raw('e.paid_at'), amt: Prisma.raw('e.paid_amount_cents'), status: Prisma.raw(`e.status = 'PAID'`) };
}

export function monthKeys(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export interface DreLine {
  key: string;
  categoryId: string | null;
  name: string;
  kind: 'INCOME' | 'EXPENSE' | 'RESULT';
  depth: number;
  isGroup: boolean;
  monthly: number[];
  totalCents: number;
}

interface CatRow {
  categoryId: string | null;
  name: string;
  /** Nomes do ancestral mais alto até a categoria. */
  path: string[];
  rootId: string | null;
  rootName: string;
}

@Injectable()
export class LedgerReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: LedgerAccountsService,
    private readonly categories: LedgerCategoriesService,
  ) {}

  /* ───────── utilitários ───────── */

  private filter(q: ReportQueryDto, defaults: { from: string; to: string }): Filter {
    const from = q.from ?? defaults.from;
    const to = q.to ?? defaults.to;
    parseDay(from);
    parseDay(to);
    if (from > to) throw new BadRequestException('A data inicial é depois da final.');
    if (monthKeys(from, to).length > MAX_MONTHS) throw new BadRequestException(`Período máximo de ${MAX_MONTHS} meses.`);
    return { from, to, branchId: q.branchId, accountId: q.accountId, costCenterId: q.costCenterId, basis: q.basis ?? 'cash' };
  }

  private yearDefault() {
    const t = fmtDay(todayDay()) as string;
    return { from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31` };
  }

  private monthDefault() {
    const t = fmtDay(todayDay()) as string;
    const last = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).getUTCDate();
    return { from: `${t.slice(0, 7)}-01`, to: `${t.slice(0, 7)}-${String(last).padStart(2, '0')}` };
  }

  /** Condições do `WHERE` sobre `ledger_entries e`. Transferências ficam de fora (use `kinds`). */
  private where(
    tenantId: string,
    f: Filter,
    opts: { kinds?: LedgerEntryKind[]; costCenter?: boolean; range?: boolean } = {},
  ): Prisma.Sql {
    const b = basisSql(f.basis);
    const kinds = (opts.kinds ?? ['INCOME', 'EXPENSE']).map((k) => Prisma.raw(`'${k}'`));
    const conds: Prisma.Sql[] = [
      Prisma.sql`e.tenant_id = ${tenantId}::uuid`,
      b.status,
      Prisma.sql`e.kind IN (${Prisma.join(kinds)})`,
    ];
    if (opts.range !== false) conds.push(Prisma.sql`${b.date} BETWEEN ${f.from}::date AND ${f.to}::date`);
    if (f.branchId) conds.push(Prisma.sql`e.branch_id = ${f.branchId}::uuid`);
    if (f.accountId) conds.push(Prisma.sql`e.account_id = ${f.accountId}::uuid`);
    if (f.costCenterId && opts.costCenter !== false) {
      conds.push(
        Prisma.sql`EXISTS (SELECT 1 FROM ledger_entry_splits s WHERE s.entry_id = e.id AND s.cost_center_id = ${f.costCenterId}::uuid)`,
      );
    }
    return Prisma.join(conds, ' AND ');
  }

  /** Valor do lançamento na base; com filtro de centro de custo, só a parte do rateio dele (proporcional ao pago). */
  private amt(f: Filter): Prisma.Sql {
    const { amt } = basisSql(f.basis);
    if (!f.costCenterId) return Prisma.sql`${amt}`;
    return Prisma.sql`ROUND((SELECT SUM(s.amount_cents) FROM ledger_entry_splits s WHERE s.entry_id = e.id AND s.cost_center_id = ${f.costCenterId}::uuid)::numeric * ${amt} / NULLIF(e.amount_cents, 0))`;
  }

  private async categoryIndex(tenantId: string) {
    const tree = await this.categories.tree(tenantId, { includeArchived: true });
    const byId = new Map<string, CatRow>();
    const visit = (nodes: CategoryNode[], path: string[], root: CategoryNode | null) => {
      for (const n of nodes) {
        const r = root ?? n;
        const p = [...path, n.name];
        byId.set(n.id, { categoryId: n.id, name: n.name, path: p, rootId: r.id, rootName: r.name });
        visit(n.children, p, r);
      }
    };
    visit(tree, [], null);
    return { tree, byId };
  }

  private async sumsByCategory(tenantId: string, f: Filter, kind: LedgerCategoryKind) {
    const b = basisSql(f.basis);
    const rows = await this.prisma.$queryRaw<{ category_id: string | null; total: bigint | null; cnt: bigint }[]>(Prisma.sql`
      SELECT e.category_id, SUM(${this.amt(f)}) AS total, COUNT(*) AS cnt
      FROM ledger_entries e
      WHERE ${this.where(tenantId, f, { kinds: [kind] })}
      GROUP BY e.category_id`);
    return rows.map((r) => ({ categoryId: r.category_id, total: num(r.total), count: num(r.cnt) }));
  }

  /** Contas do recorte, inclusive arquivadas: o saldo delas faz parte do período (somem dos seletores, não dos relatórios). */
  private async selectedAccountIds(tenantId: string, f: Pick<Filter, 'accountId' | 'branchId'>) {
    const rows = await this.prisma.ledgerAccount.findMany({
      where: {
        tenantId,
        ...(f.accountId ? { id: f.accountId } : {}),
        ...(f.branchId ? { branchId: f.branchId } : {}),
      },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async branches(tenantId: string) {
    const items = await this.prisma.churchBranch.findMany({
      where: { tenantId, active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true },
    });
    return { items };
  }

  /* ───────── visão geral ───────── */

  async overview(tenantId: string, q: ReportQueryDto) {
    const f = this.filter({ ...q, basis: 'cash' }, this.monthDefault());
    const today = todayDay();
    const todayStr = fmtDay(today) as string;
    const in30 = fmtDay(addDays(today, 30)) as string;
    const branch = f.branchId ? Prisma.sql`AND e.branch_id = ${f.branchId}::uuid` : Prisma.empty;

    // Série de 12 meses terminando no mês do fim do período.
    const endY = Number(f.to.slice(0, 4));
    const endM = Number(f.to.slice(5, 7));
    const startDate = new Date(Date.UTC(endY, endM - 12, 1));
    const seriesFrom = startDate.toISOString().slice(0, 10);
    const seriesTo = fmtDay(new Date(Date.UTC(endY, endM, 0))) as string;
    const seriesFilter: Filter = { ...f, from: seriesFrom, to: seriesTo };

    const [series, open, accountIds, balances, catIndex, expenseByCategory, costCenters, upcoming, budget] = await Promise.all([
      this.prisma.$queryRaw<{ month: string; kind: string; total: bigint | null }[]>(Prisma.sql`
        SELECT to_char(e.paid_at, 'YYYY-MM') AS month, e.kind::text AS kind, SUM(${this.amt(seriesFilter)}) AS total
        FROM ledger_entries e
        WHERE ${this.where(tenantId, seriesFilter)}
        GROUP BY 1, 2`),
      this.prisma.$queryRaw<{ bucket: string; kind: string; total: bigint | null; cnt: bigint }[]>(Prisma.sql`
        SELECT CASE WHEN e.due_date < ${todayStr}::date THEN 'overdue' ELSE 'next30' END AS bucket,
               e.kind::text AS kind, SUM(e.amount_cents) AS total, COUNT(*) AS cnt
        FROM ledger_entries e
        WHERE e.tenant_id = ${tenantId}::uuid AND e.status = 'OPEN' AND e.kind IN ('INCOME','EXPENSE')
          AND e.due_date IS NOT NULL AND e.due_date <= ${in30}::date ${branch}
        GROUP BY 1, 2`),
      this.prisma.ledgerAccount.findMany({
        where: { tenantId, archivedAt: null, ...(f.branchId ? { branchId: f.branchId } : {}) },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, kind: true },
      }),
      this.accounts.balances(tenantId),
      this.categoryIndex(tenantId),
      this.sumsByCategory(tenantId, f, 'EXPENSE'),
      this.costCenters(tenantId, { ...q, basis: 'cash', kind: 'EXPENSE', from: f.from, to: f.to }),
      this.prisma.ledgerEntry.findMany({
        where: {
          tenantId,
          status: LedgerEntryStatus.OPEN,
          kind: { in: [LedgerEntryKind.INCOME, LedgerEntryKind.EXPENSE] },
          dueDate: { gte: today },
          ...(f.branchId ? { branchId: f.branchId } : {}),
        },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 8,
        select: { id: true, kind: true, description: true, amountCents: true, dueDate: true, contact: { select: { name: true } } },
      }),
      this.budgetVsActual(tenantId, f, q.branchId),
    ]);

    const monthly = monthKeys(seriesFrom, seriesTo).map((m) => {
      const income = series.find((r) => r.month === m && r.kind === 'INCOME');
      const expense = series.find((r) => r.month === m && r.kind === 'EXPENSE');
      const incomeCents = num(income?.total);
      const expenseCents = num(expense?.total);
      return { month: m, incomeCents, expenseCents, resultCents: incomeCents - expenseCents };
    });
    const periodMonths = new Set(monthKeys(f.from, f.to));
    const inPeriod = monthly.filter((m) => periodMonths.has(m.month));
    // O período pode ter começado antes da janela de 12 meses (máx. 36): soma direta.
    const periodTotals = await this.periodTotals(tenantId, f);

    const pick = (bucket: string, kind: string) => open.find((r) => r.bucket === bucket && r.kind === kind);
    const accountRows = accountIds.map((a) => ({ id: a.id, name: a.name, kind: a.kind, balanceCents: balances.get(a.id) ?? 0 }));
    const byCategory = new Map<string, { id: string | null; name: string; totalCents: number }>();
    for (const r of expenseByCategory) {
      const c = r.categoryId ? catIndex.byId.get(r.categoryId) : undefined;
      const key = c?.rootId ?? 'none';
      const cur = byCategory.get(key) ?? { id: c?.rootId ?? null, name: c?.rootName ?? 'Sem categoria', totalCents: 0 };
      cur.totalCents += r.total;
      byCategory.set(key, cur);
    }

    return {
      period: { from: f.from, to: f.to },
      month: {
        receivedCents: periodTotals.income,
        paidCents: periodTotals.expense,
        resultCents: periodTotals.income - periodTotals.expense,
      },
      totalBalanceCents: accountRows.reduce((s, a) => s + a.balanceCents, 0),
      receivable30Cents: num(pick('next30', 'INCOME')?.total),
      payable30Cents: num(pick('next30', 'EXPENSE')?.total),
      overdueReceivableCents: num(pick('overdue', 'INCOME')?.total),
      overduePayableCents: num(pick('overdue', 'EXPENSE')?.total),
      overdueCount: num(pick('overdue', 'INCOME')?.cnt) + num(pick('overdue', 'EXPENSE')?.cnt),
      monthly,
      periodMonthly: inPeriod,
      expenseByCostCenter: costCenters.rows
        .filter((r) => r.expenseCents > 0)
        .map((r) => ({ costCenterId: r.costCenterId, name: r.name, totalCents: r.expenseCents }))
        .sort((a, b) => b.totalCents - a.totalCents),
      expenseByCategory: [...byCategory.values()].filter((r) => r.totalCents > 0).sort((a, b) => b.totalCents - a.totalCents),
      accounts: accountRows,
      upcoming: upcoming.map((e) => ({
        id: e.id,
        kind: e.kind,
        description: e.description,
        amountCents: e.amountCents,
        dueDate: fmtDay(e.dueDate),
        contactName: e.contact?.name ?? null,
      })),
      budget,
    };
  }

  private async periodTotals(tenantId: string, f: Filter) {
    const b = basisSql(f.basis);
    const rows = await this.prisma.$queryRaw<{ kind: string; total: bigint | null }[]>(Prisma.sql`
      SELECT e.kind::text AS kind, SUM(${this.amt(f)}) AS total FROM ledger_entries e
      WHERE ${this.where(tenantId, f)} GROUP BY e.kind`);
    return {
      income: num(rows.find((r) => r.kind === 'INCOME')?.total),
      expense: num(rows.find((r) => r.kind === 'EXPENSE')?.total),
    };
  }

  /** Orçado × realizado (competência) do orçamento ativo; `null` quando não há orçamento ativo para o período. */
  private async budgetVsActual(tenantId: string, f: Filter, branchId?: string) {
    const months = monthKeys(f.from, f.to);
    const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];
    const budgets = await this.prisma.ledgerBudget.findMany({
      where: {
        tenantId,
        year: { in: years },
        status: { equals: 'ACTIVE', mode: 'insensitive' },
        ...(branchId ? { OR: [{ branchId }, { branchId: null }] } : {}),
      },
      select: { id: true, year: true },
    });
    if (budgets.length === 0) return null;
    const year = new Map(budgets.map((b) => [b.id, b.year]));
    const lines = await this.prisma.ledgerBudgetLine.findMany({
      where: { tenantId, budgetId: { in: budgets.map((b) => b.id) } },
      select: { budgetId: true, categoryId: true, month: true, amountCents: true },
    });
    const inPeriod = new Set(months);
    const planned = new Map<string, number>();
    for (const l of lines) {
      const key = `${year.get(l.budgetId)}-${String(l.month).padStart(2, '0')}`;
      if (!inPeriod.has(key)) continue;
      planned.set(l.categoryId, (planned.get(l.categoryId) ?? 0) + l.amountCents);
    }
    if (planned.size === 0) return null;
    const compFilter: Filter = { ...f, basis: 'competence' };
    const [income, expense, idx] = await Promise.all([
      this.sumsByCategory(tenantId, compFilter, 'INCOME'),
      this.sumsByCategory(tenantId, compFilter, 'EXPENSE'),
      this.categoryIndex(tenantId),
    ]);
    const actual = new Map<string, number>();
    for (const r of [...income, ...expense]) if (r.categoryId) actual.set(r.categoryId, r.total);
    const kindOf = new Map<string, LedgerCategoryKind>();
    const walk = (nodes: CategoryNode[]) => {
      for (const n of nodes) {
        kindOf.set(n.id, n.kind);
        walk(n.children);
      }
    };
    walk(idx.tree);
    const rows = [...planned.entries()].map(([categoryId, budgetCents]) => ({
      categoryId,
      name: idx.byId.get(categoryId)?.path.join(' › ') ?? 'Categoria',
      kind: kindOf.get(categoryId) ?? 'EXPENSE',
      budgetCents,
      actualCents: actual.get(categoryId) ?? 0,
    }));
    return { rows: rows.sort((a, b) => b.budgetCents - a.budgetCents) };
  }

  /* ───────── DRE ───────── */

  async dre(tenantId: string, q: ReportQueryDto) {
    const f = this.filter(q, this.yearDefault());
    const months = monthKeys(f.from, f.to);
    const b = basisSql(f.basis);
    const [rows, idx] = await Promise.all([
      this.prisma.$queryRaw<{ category_id: string | null; kind: string; month: string; total: bigint | null }[]>(Prisma.sql`
        SELECT e.category_id, e.kind::text AS kind, to_char(${b.date}, 'YYYY-MM') AS month, SUM(${this.amt(f)}) AS total
        FROM ledger_entries e WHERE ${this.where(tenantId, f)} GROUP BY 1, 2, 3`),
      this.categoryIndex(tenantId),
    ]);
    const mIndex = new Map(months.map((m, i) => [m, i]));
    const own = new Map<string, number[]>();
    const uncategorized: Record<string, number[]> = { INCOME: months.map(() => 0), EXPENSE: months.map(() => 0) };
    for (const r of rows) {
      const i = mIndex.get(r.month);
      if (i === undefined) continue;
      const arr = r.category_id ? (own.get(r.category_id) ?? months.map(() => 0)) : uncategorized[r.kind];
      arr[i] += num(r.total);
      if (r.category_id) own.set(r.category_id, arr);
    }
    const zero = () => months.map(() => 0);
    const add = (a: number[], b2: number[]) => a.map((v, i) => v + b2[i]);
    const sumOf = (n: CategoryNode): number[] => n.children.reduce((acc, c) => add(acc, sumOf(c)), own.get(n.id) ?? zero());

    const lines: DreLine[] = [];
    const totals: Record<string, number[]> = {};
    for (const kind of ['INCOME', 'EXPENSE'] as const) {
      const roots = idx.tree.filter((n) => n.kind === kind);
      const sub: DreLine[] = [];
      const emit = (n: CategoryNode, depth: number) => {
        const monthly = sumOf(n);
        if (monthly.every((v) => v === 0)) return;
        sub.push({
          key: n.id,
          categoryId: n.id,
          name: n.name,
          kind,
          depth,
          isGroup: n.children.length > 0,
          monthly,
          totalCents: monthly.reduce((s, v) => s + v, 0),
        });
        n.children.forEach((c) => emit(c, depth + 1));
      };
      roots.forEach((r) => emit(r, 1));
      if (uncategorized[kind].some((v) => v !== 0)) {
        const monthly = uncategorized[kind];
        sub.push({ key: `none-${kind}`, categoryId: null, name: 'Sem categoria', kind, depth: 1, isGroup: false, monthly, totalCents: monthly.reduce((s, v) => s + v, 0) });
      }
      const total = [...roots.map(sumOf), uncategorized[kind]].reduce((acc, v) => add(acc, v), zero());
      totals[kind] = total;
      lines.push({
        key: `total-${kind}`,
        categoryId: null,
        name: kind === 'INCOME' ? 'Receitas' : 'Despesas',
        kind,
        depth: 0,
        isGroup: true,
        monthly: total,
        totalCents: total.reduce((s, v) => s + v, 0),
      });
      lines.push(...sub);
    }
    const result = totals.INCOME.map((v, i) => v - totals.EXPENSE[i]);
    lines.push({
      key: 'result',
      categoryId: null,
      name: 'Resultado do período',
      kind: 'RESULT',
      depth: 0,
      isGroup: true,
      monthly: result,
      totalCents: result.reduce((s, v) => s + v, 0),
    });
    return { period: { from: f.from, to: f.to }, basis: f.basis, months, lines };
  }

  /* ───────── fluxo de caixa ───────── */

  async cashFlow(tenantId: string, q: ReportQueryDto) {
    const f = this.filter({ ...q, basis: 'cash' }, this.yearDefault());
    const months = monthKeys(f.from, f.to);
    const todayStr = fmtDay(todayDay()) as string;
    const where = this.where(tenantId, f);
    const scope = [
      f.branchId ? Prisma.sql`AND e.branch_id = ${f.branchId}::uuid` : Prisma.empty,
      f.accountId ? Prisma.sql`AND e.account_id = ${f.accountId}::uuid` : Prisma.empty,
      f.costCenterId
        ? Prisma.sql`AND EXISTS (SELECT 1 FROM ledger_entry_splits s WHERE s.entry_id = e.id AND s.cost_center_id = ${f.costCenterId}::uuid)`
        : Prisma.empty,
    ];
    const accountIds = await this.selectedAccountIds(tenantId, f);
    const [realized, projected, transfersOut, transfersIn, opening] = await Promise.all([
      this.prisma.$queryRaw<{ month: string; kind: string; total: bigint | null }[]>(Prisma.sql`
        SELECT to_char(e.paid_at, 'YYYY-MM') AS month, e.kind::text AS kind, SUM(${this.amt(f)}) AS total
        FROM ledger_entries e WHERE ${where} GROUP BY 1, 2`),
      this.prisma.$queryRaw<{ month: string; kind: string; total: bigint | null }[]>(Prisma.sql`
        SELECT to_char(GREATEST(COALESCE(e.due_date, e.competence_date), ${todayStr}::date), 'YYYY-MM') AS month,
               e.kind::text AS kind, SUM(${this.amt({ ...f, basis: 'competence' })}) AS total
        FROM ledger_entries e
        WHERE e.tenant_id = ${tenantId}::uuid AND e.status = 'OPEN' AND e.kind IN ('INCOME','EXPENSE')
          AND GREATEST(COALESCE(e.due_date, e.competence_date), ${todayStr}::date) BETWEEN ${f.from}::date AND ${f.to}::date
          ${Prisma.join(scope, ' ')}
        GROUP BY 1, 2`),
      f.accountId
        ? this.prisma.$queryRaw<{ month: string; total: bigint | null }[]>(Prisma.sql`
            SELECT to_char(e.paid_at, 'YYYY-MM') AS month, SUM(e.paid_amount_cents) AS total
            FROM ledger_entries e
            WHERE e.tenant_id = ${tenantId}::uuid AND e.kind = 'TRANSFER' AND e.status = 'PAID'
              AND e.account_id = ${f.accountId}::uuid AND e.paid_at BETWEEN ${f.from}::date AND ${f.to}::date
            GROUP BY 1`)
        : Promise.resolve([] as { month: string; total: bigint | null }[]),
      f.accountId
        ? this.prisma.$queryRaw<{ month: string; total: bigint | null }[]>(Prisma.sql`
            SELECT to_char(e.paid_at, 'YYYY-MM') AS month, SUM(e.paid_amount_cents) AS total
            FROM ledger_entries e
            WHERE e.tenant_id = ${tenantId}::uuid AND e.kind = 'TRANSFER' AND e.status = 'PAID'
              AND e.transfer_account_id = ${f.accountId}::uuid AND e.paid_at BETWEEN ${f.from}::date AND ${f.to}::date
            GROUP BY 1`)
        : Promise.resolve([] as { month: string; total: bigint | null }[]),
      this.accounts.balances(tenantId, addDays(parseDay(f.from), -1)),
    ]);
    const get = (rows: { month: string; kind?: string; total: bigint | null }[], m: string, kind?: string) =>
      num(rows.find((r) => r.month === m && (kind === undefined || r.kind === kind))?.total);

    let running = accountIds.reduce((s, id) => s + (opening.get(id) ?? 0), 0);
    const startCents = running;
    const rows = months.map((m) => {
      const inCents = get(realized, m, 'INCOME');
      const outCents = get(realized, m, 'EXPENSE');
      const transferInCents = get(transfersIn, m);
      const transferOutCents = get(transfersOut, m);
      const projectedInCents = get(projected, m, 'INCOME');
      const projectedOutCents = get(projected, m, 'EXPENSE');
      const openingCents = running;
      running += inCents - outCents + transferInCents - transferOutCents + projectedInCents - projectedOutCents;
      return {
        month: m,
        openingCents,
        inCents,
        outCents,
        transferInCents,
        transferOutCents,
        projectedInCents,
        projectedOutCents,
        closingCents: running,
      };
    });
    return { period: { from: f.from, to: f.to }, openingCents: startCents, closingCents: running, months: rows };
  }

  /* ───────── centros de custo ───────── */

  async costCenters(tenantId: string, q: ReportQueryDto) {
    const f = this.filter(q, this.yearDefault());
    const b = basisSql(f.basis);
    const kinds: LedgerEntryKind[] = q.kind ? [q.kind] : ['INCOME', 'EXPENSE'];
    const where = this.where(tenantId, f, { kinds, costCenter: false });
    const ccFilter = f.costCenterId ? Prisma.sql`AND s.cost_center_id = ${f.costCenterId}::uuid` : Prisma.empty;
    const [splits, rest, centers] = await Promise.all([
      this.prisma.$queryRaw<{ cc: string; kind: string; total: bigint | null; cnt: bigint }[]>(Prisma.sql`
        SELECT s.cost_center_id AS cc, e.kind::text AS kind,
               SUM(ROUND(s.amount_cents::numeric * ${b.amt}::numeric / NULLIF(e.amount_cents, 0))) AS total,
               COUNT(DISTINCT e.id) AS cnt
        FROM ledger_entries e JOIN ledger_entry_splits s ON s.entry_id = e.id
        WHERE ${where} ${ccFilter}
        GROUP BY 1, 2`),
      f.costCenterId
        ? Promise.resolve([] as { kind: string; total: bigint | null; cnt: bigint }[])
        : this.prisma.$queryRaw<{ kind: string; total: bigint | null; cnt: bigint }[]>(Prisma.sql`
            SELECT e.kind::text AS kind,
                   SUM(${b.amt} - COALESCE(ROUND(sp.total::numeric * ${b.amt}::numeric / NULLIF(e.amount_cents, 0)), 0)) AS total,
                   COUNT(*) AS cnt
            FROM ledger_entries e
            LEFT JOIN (SELECT entry_id, SUM(amount_cents) AS total FROM ledger_entry_splits
                       WHERE tenant_id = ${tenantId}::uuid GROUP BY entry_id) sp ON sp.entry_id = e.id
            WHERE ${where} AND COALESCE(sp.total, 0) < e.amount_cents
            GROUP BY 1`),
      this.prisma.ledgerCostCenter.findMany({ where: { tenantId }, select: { id: true, name: true, code: true } }),
    ]);
    const nameOf = new Map(centers.map((c) => [c.id, c.code ? `${c.code} · ${c.name}` : c.name]));
    const map = new Map<string, { costCenterId: string | null; name: string; incomeCents: number; expenseCents: number; count: number }>();
    const slot = (id: string | null) => {
      const key = id ?? 'none';
      let cur = map.get(key);
      if (!cur) {
        cur = { costCenterId: id, name: id ? (nameOf.get(id) ?? 'Centro de custo') : 'Sem centro de custo', incomeCents: 0, expenseCents: 0, count: 0 };
        map.set(key, cur);
      }
      return cur;
    };
    for (const r of splits) {
      const c = slot(r.cc);
      if (r.kind === 'INCOME') c.incomeCents += num(r.total);
      else c.expenseCents += num(r.total);
      c.count += num(r.cnt);
    }
    for (const r of rest) {
      const c = slot(null);
      if (r.kind === 'INCOME') c.incomeCents += num(r.total);
      else c.expenseCents += num(r.total);
      c.count += num(r.cnt);
    }
    const out = [...map.values()]
      .filter((r) => r.incomeCents !== 0 || r.expenseCents !== 0)
      .map((r) => ({ ...r, resultCents: r.incomeCents - r.expenseCents }))
      .sort((a, b2) => b2.expenseCents + b2.incomeCents - (a.expenseCents + a.incomeCents));
    return {
      period: { from: f.from, to: f.to },
      basis: f.basis,
      rows: out,
      totals: {
        incomeCents: out.reduce((s, r) => s + r.incomeCents, 0),
        expenseCents: out.reduce((s, r) => s + r.expenseCents, 0),
      },
    };
  }

  /* ───────── categoria, fornecedor, membro ───────── */

  async byCategory(tenantId: string, q: ReportQueryDto) {
    const f = this.filter(q, this.yearDefault());
    const kind: LedgerCategoryKind = q.kind ?? 'EXPENSE';
    const [sums, idx] = await Promise.all([this.sumsByCategory(tenantId, f, kind), this.categoryIndex(tenantId)]);
    const total = sums.reduce((s, r) => s + r.total, 0);
    const rows = sums
      .map((r) => ({
        categoryId: r.categoryId,
        name: r.categoryId ? (idx.byId.get(r.categoryId)?.path.join(' › ') ?? 'Categoria') : 'Sem categoria',
        groupName: r.categoryId ? (idx.byId.get(r.categoryId)?.rootName ?? '') : '',
        totalCents: r.total,
        count: r.count,
        sharePct: total > 0 ? Math.round((r.total / total) * 1000) / 10 : 0,
      }))
      .filter((r) => r.totalCents !== 0)
      .sort((a, b) => b.totalCents - a.totalCents);
    return { period: { from: f.from, to: f.to }, basis: f.basis, kind, totalCents: total, rows };
  }

  async bySupplier(tenantId: string, q: ReportQueryDto) {
    const f = this.filter(q, this.yearDefault());
    const kind: LedgerEntryKind = q.kind ?? 'EXPENSE';
    const b = basisSql(f.basis);
    const rows = await this.prisma.$queryRaw<{ contact_id: string | null; total: bigint | null; cnt: bigint; last: Date | null }[]>(Prisma.sql`
      SELECT e.contact_id, SUM(${this.amt(f)}) AS total, COUNT(*) AS cnt, MAX(${b.date}) AS last
      FROM ledger_entries e WHERE ${this.where(tenantId, f, { kinds: [kind] })}
      GROUP BY e.contact_id ORDER BY total DESC NULLS LAST LIMIT ${q.limit ?? 500}`);
    const contacts = await this.prisma.ledgerContact.findMany({
      where: { tenantId, id: { in: rows.map((r) => r.contact_id).filter((v): v is string => !!v) } },
      select: { id: true, name: true, document: true },
    });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const total = rows.reduce((s, r) => s + num(r.total), 0);
    return {
      period: { from: f.from, to: f.to },
      basis: f.basis,
      kind,
      totalCents: total,
      rows: rows.map((r) => ({
        contactId: r.contact_id,
        name: r.contact_id ? (byId.get(r.contact_id)?.name ?? 'Contato') : kind === 'EXPENSE' ? 'Sem fornecedor' : 'Sem contato',
        document: r.contact_id ? (byId.get(r.contact_id)?.document ?? null) : null,
        totalCents: num(r.total),
        count: num(r.cnt),
        lastDate: fmtDay(r.last),
        sharePct: total > 0 ? Math.round((num(r.total) / total) * 1000) / 10 : 0,
      })),
    };
  }

  async byMember(tenantId: string, q: ReportQueryDto) {
    const f = this.filter(q, this.yearDefault());
    const b = basisSql(f.basis);
    const rows = await this.prisma.$queryRaw<{ member_id: string; total: bigint | null; cnt: bigint; last: Date | null }[]>(Prisma.sql`
      SELECT e.member_id, SUM(${this.amt(f)}) AS total, COUNT(*) AS cnt, MAX(${b.date}) AS last
      FROM ledger_entries e
      WHERE ${this.where(tenantId, f, { kinds: ['INCOME'] })} AND e.member_id IS NOT NULL
      GROUP BY e.member_id ORDER BY total DESC NULLS LAST LIMIT ${q.limit ?? 1000}`);
    const members = await this.prisma.member.findMany({
      where: { tenantId, id: { in: rows.map((r) => r.member_id) } },
      select: { id: true, fullName: true },
    });
    const byId = new Map(members.map((m) => [m.id, m.fullName]));
    const total = rows.reduce((s, r) => s + num(r.total), 0);
    return {
      period: { from: f.from, to: f.to },
      basis: f.basis,
      totalCents: total,
      memberCount: rows.length,
      rows: rows.map((r) => ({
        memberId: r.member_id,
        name: byId.get(r.member_id) ?? 'Membro removido',
        totalCents: num(r.total),
        count: num(r.cnt),
        lastDate: fmtDay(r.last),
        averageCents: num(r.cnt) > 0 ? Math.round(num(r.total) / num(r.cnt)) : 0,
      })),
    };
  }

  /* ───────── prestação de contas ───────── */

  async accountability(tenantId: string, q: ReportQueryDto) {
    const f = this.filter(q, this.monthDefault());
    const ids = await this.selectedAccountIds(tenantId, f);
    const dayBefore = addDays(parseDay(f.from), -1);
    const [accountRows, opening, closing, income, expense, idx, top] = await Promise.all([
      this.prisma.ledgerAccount.findMany({
        where: { tenantId, id: { in: ids } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, kind: true, archivedAt: true },
      }),
      this.accounts.balances(tenantId, dayBefore),
      this.accounts.balances(tenantId, parseDay(f.to)),
      this.sumsByCategory(tenantId, f, 'INCOME'),
      this.sumsByCategory(tenantId, f, 'EXPENSE'),
      this.categoryIndex(tenantId),
      this.topExpenses(tenantId, f),
    ]);
    const group = (sums: { categoryId: string | null; total: number; count: number }[]) => {
      const map = new Map<string, { categoryId: string | null; name: string; totalCents: number; count: number }>();
      for (const r of sums) {
        const c = r.categoryId ? idx.byId.get(r.categoryId) : undefined;
        const key = c?.rootId ?? 'none';
        const cur = map.get(key) ?? { categoryId: c?.rootId ?? null, name: c?.rootName ?? 'Sem categoria', totalCents: 0, count: 0 };
        cur.totalCents += r.total;
        cur.count += r.count;
        map.set(key, cur);
      }
      return [...map.values()].filter((r) => r.totalCents !== 0).sort((a, b) => b.totalCents - a.totalCents);
    };
    // Conta arquivada e zerada no período não precisa aparecer.
    const shown = accountRows.filter((a) => !a.archivedAt || opening.get(a.id) || closing.get(a.id));
    const accounts = shown.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      openingCents: opening.get(a.id) ?? 0,
      closingCents: closing.get(a.id) ?? 0,
    }));
    const incomeGroups = group(income);
    const expenseGroups = group(expense);
    const incomeCents = incomeGroups.reduce((s, r) => s + r.totalCents, 0);
    const expenseCents = expenseGroups.reduce((s, r) => s + r.totalCents, 0);
    return {
      period: { from: f.from, to: f.to },
      basis: f.basis,
      accounts,
      openingCents: accounts.reduce((s, a) => s + a.openingCents, 0),
      closingCents: accounts.reduce((s, a) => s + a.closingCents, 0),
      incomeCents,
      expenseCents,
      resultCents: incomeCents - expenseCents,
      incomeGroups,
      expenseGroups,
      topExpenses: top,
    };
  }

  private async topExpenses(tenantId: string, f: Filter) {
    const b = basisSql(f.basis);
    const rows = await this.prisma.$queryRaw<
      { id: string; description: string; amt: bigint; date: Date; category_id: string | null; contact: string | null }[]
    >(Prisma.sql`
      SELECT e.id, e.description, ${this.amt(f)} AS amt, ${b.date} AS date, e.category_id, c.name AS contact
      FROM ledger_entries e LEFT JOIN ledger_contacts c ON c.id = e.contact_id
      WHERE ${this.where(tenantId, f, { kinds: ['EXPENSE'] })}
      ORDER BY amt DESC, e.id LIMIT 10`);
    const idx = await this.categoryIndex(tenantId);
    return rows.map((r) => ({
      id: r.id,
      description: r.description,
      amountCents: num(r.amt),
      date: fmtDay(r.date),
      categoryName: r.category_id ? (idx.byId.get(r.category_id)?.name ?? null) : null,
      contactName: r.contact,
    }));
  }
}
