import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { CreateBudgetDto, PutGridDto } from './dto/budget.dto';

export const BUDGET_STATUS = { DRAFT: 'DRAFT', ACTIVE: 'ACTIVE' } as const;

export interface BudgetView {
  id: string;
  year: number;
  name: string;
  status: string;
  branchId: string | null;
  branchName: string | null;
  incomeCents: number;
  expenseCents: number;
  updatedAt: string;
}

const num = (v: unknown) => Number(v ?? 0);

@Injectable()
export class LedgerBudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async getOrThrow(tenantId: string, id: string) {
    const b = await this.prisma.ledgerBudget.findFirst({ where: { id, tenantId } });
    if (!b) throw new NotFoundException('Orçamento não encontrado.');
    return b;
  }

  async list(tenantId: string, year?: number) {
    const budgets = await this.prisma.ledgerBudget.findMany({
      where: { tenantId, ...(year ? { year } : {}) },
      orderBy: [{ year: 'desc' }, { createdAt: 'desc' }],
    });
    const branchIds = [...new Set(budgets.map((b) => b.branchId).filter((x): x is string => !!x))];
    type SumRow = { budget_id: string; kind: string; total: bigint | null };
    const [branches, sums] = await Promise.all([
      branchIds.length
        ? this.prisma.churchBranch.findMany({ where: { tenantId, id: { in: branchIds } }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
      budgets.length
        ? this.prisma.$queryRaw<SumRow[]>(Prisma.sql`
            SELECT l.budget_id, c.kind::text AS kind, SUM(l.amount_cents) AS total
            FROM ledger_budget_lines l JOIN ledger_categories c ON c.id = l.category_id
            WHERE l.tenant_id = ${tenantId}::uuid AND l.budget_id IN (${Prisma.join(budgets.map((b) => Prisma.sql`${b.id}::uuid`))})
            GROUP BY 1, 2`)
        : Promise.resolve([] as SumRow[]),
    ]);
    const bname = new Map(branches.map((b) => [b.id, b.name]));
    const items: BudgetView[] = budgets.map((b) => ({
      id: b.id,
      year: b.year,
      name: b.name,
      status: b.status.toUpperCase(),
      branchId: b.branchId,
      branchName: b.branchId ? (bname.get(b.branchId) ?? null) : null,
      incomeCents: num(sums.find((s) => s.budget_id === b.id && s.kind === 'INCOME')?.total),
      expenseCents: num(sums.find((s) => s.budget_id === b.id && s.kind === 'EXPENSE')?.total),
      updatedAt: b.updatedAt.toISOString(),
    }));
    return { items };
  }

  async create(tenantId: string, actorId: string, dto: CreateBudgetDto) {
    if (dto.branchId) {
      const br = await this.prisma.churchBranch.findFirst({ where: { id: dto.branchId, tenantId }, select: { id: true } });
      if (!br) throw new BadRequestException('Filial não encontrada.');
    }
    let source: { id: string } | null = null;
    if (dto.copyFromBudgetId) source = await this.getOrThrow(tenantId, dto.copyFromBudgetId);
    const created = await this.prisma.$transaction(async (tx) => {
      const b = await tx.ledgerBudget.create({
        data: {
          tenantId,
          year: dto.year,
          branchId: dto.branchId ?? null,
          name: dto.name?.trim() || `Orçamento ${dto.year}`,
          status: BUDGET_STATUS.DRAFT,
        },
      });
      if (source) {
        const lines = await tx.ledgerBudgetLine.findMany({ where: { tenantId, budgetId: source.id } });
        if (lines.length) {
          await tx.ledgerBudgetLine.createMany({
            data: lines.map((l) => ({ tenantId, budgetId: b.id, categoryId: l.categoryId, costCenterId: l.costCenterId, month: l.month, amountCents: l.amountCents })),
          });
        }
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBudget', entityId: b.id, action: 'CREATE', after: { year: b.year, name: b.name, branchId: b.branchId, copiedFrom: source?.id ?? null } },
        tx,
      );
      return b;
    });
    return { id: created.id };
  }

  async rename(tenantId: string, actorId: string, id: string, name: string) {
    const before = await this.getOrThrow(tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBudget.update({ where: { id }, data: { name: name.trim() } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBudget', entityId: id, action: 'UPDATE', before: { name: before.name }, after: { name: name.trim() } },
        tx,
      );
    });
    return { id };
  }

  async remove(tenantId: string, actorId: string, id: string) {
    const b = await this.getOrThrow(tenantId, id);
    if (b.status.toUpperCase() === BUDGET_STATUS.ACTIVE) throw new ConflictException('Desative o orçamento antes de excluir.');
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBudget.delete({ where: { id } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBudget', entityId: id, action: 'DELETE', before: { year: b.year, name: b.name } },
        tx,
      );
    });
  }

  /** Só um orçamento ativo por ano e filial: o ativo anterior volta a rascunho. */
  async activate(tenantId: string, actorId: string, id: string) {
    const b = await this.getOrThrow(tenantId, id);
    const lines = await this.prisma.ledgerBudgetLine.count({ where: { tenantId, budgetId: id } });
    if (!lines) throw new BadRequestException('Preencha ao menos um valor antes de ativar.');
    await this.prisma.$transaction(async (tx) => {
      const demoted = await tx.ledgerBudget.updateMany({
        where: { tenantId, year: b.year, branchId: b.branchId, id: { not: id }, status: { equals: BUDGET_STATUS.ACTIVE, mode: 'insensitive' } },
        data: { status: BUDGET_STATUS.DRAFT },
      });
      await tx.ledgerBudget.update({ where: { id }, data: { status: BUDGET_STATUS.ACTIVE } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBudget', entityId: id, action: 'UPDATE', before: { status: b.status }, after: { status: 'ACTIVE' }, meta: { demoted: demoted.count } },
        tx,
      );
    });
    return { id, status: 'ACTIVE' as const };
  }

  async deactivate(tenantId: string, actorId: string, id: string) {
    const b = await this.getOrThrow(tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBudget.update({ where: { id }, data: { status: BUDGET_STATUS.DRAFT } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBudget', entityId: id, action: 'UPDATE', before: { status: b.status }, after: { status: 'DRAFT' } },
        tx,
      );
    });
    return { id, status: 'DRAFT' as const };
  }

  /* ───────── Grade categoria × 12 meses ───────── */

  async grid(tenantId: string, id: string) {
    const b = await this.getOrThrow(tenantId, id);
    const lines = await this.prisma.ledgerBudgetLine.findMany({ where: { tenantId, budgetId: id } });
    const rows = new Map<string, { categoryId: string; costCenterId: string | null; months: number[] }>();
    for (const l of lines) {
      const key = `${l.categoryId}|${l.costCenterId ?? ''}`;
      const row = rows.get(key) ?? { categoryId: l.categoryId, costCenterId: l.costCenterId, months: Array<number>(12).fill(0) };
      if (l.month >= 1 && l.month <= 12) row.months[l.month - 1] += l.amountCents;
      rows.set(key, row);
    }
    return {
      budget: { id: b.id, year: b.year, name: b.name, status: b.status.toUpperCase(), branchId: b.branchId },
      rows: [...rows.values()],
    };
  }

  async putGrid(tenantId: string, actorId: string, id: string, dto: PutGridDto) {
    const b = await this.getOrThrow(tenantId, id);
    const keys = new Set<string>();
    for (const r of dto.rows) {
      const k = `${r.categoryId}|${r.costCenterId ?? ''}`;
      if (keys.has(k)) throw new BadRequestException('Categoria repetida na grade (mesmo centro de custo).');
      keys.add(k);
    }
    const catIds = [...new Set(dto.rows.map((r) => r.categoryId))];
    const ccIds = [...new Set(dto.rows.map((r) => r.costCenterId).filter((x): x is string => !!x))];
    const [catCount, ccCount] = await Promise.all([
      catIds.length ? this.prisma.ledgerCategory.count({ where: { tenantId, id: { in: catIds } } }) : 0,
      ccIds.length ? this.prisma.ledgerCostCenter.count({ where: { tenantId, id: { in: ccIds } } }) : 0,
    ]);
    if (catCount !== catIds.length) throw new BadRequestException('Categoria não encontrada.');
    if (ccCount !== ccIds.length) throw new BadRequestException('Centro de custo não encontrado.');
    const data = dto.rows.flatMap((r) =>
      r.months.flatMap((amountCents, i) =>
        amountCents > 0 ? [{ tenantId, budgetId: id, categoryId: r.categoryId, costCenterId: r.costCenterId ?? null, month: i + 1, amountCents }] : [],
      ),
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerBudgetLine.deleteMany({ where: { tenantId, budgetId: id } });
      if (data.length) await tx.ledgerBudgetLine.createMany({ data });
      await tx.ledgerBudget.update({ where: { id }, data: { updatedAt: new Date() } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerBudget', entityId: id, action: 'UPDATE', meta: { rows: dto.rows.length, lines: data.length, year: b.year } },
        tx,
      );
    });
    return { id, lines: data.length };
  }

  /* ───────── Realizado e acompanhamento ───────── */

  /** Realizado por categoria e mês, pela competência (sem cancelados), no ano e na filial do orçamento. */
  private async actualsByCategoryMonth(tenantId: string, year: number, branchId: string | null, costCenterId?: string) {
    const amt = costCenterId ? Prisma.sql`s.amount_cents` : Prisma.sql`e.amount_cents`;
    const join = costCenterId
      ? Prisma.sql`JOIN ledger_entry_splits s ON s.entry_id = e.id AND s.cost_center_id = ${costCenterId}::uuid`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ category_id: string; m: number; total: bigint | null }[]>(Prisma.sql`
      SELECT e.category_id, EXTRACT(MONTH FROM e.competence_date)::int AS m, SUM(${amt}) AS total
      FROM ledger_entries e ${join}
      WHERE e.tenant_id = ${tenantId}::uuid AND e.status <> 'CANCELED' AND e.kind IN ('INCOME','EXPENSE')
        AND e.category_id IS NOT NULL
        AND e.competence_date BETWEEN ${`${year}-01-01`}::date AND ${`${year}-12-31`}::date
        ${branchId ? Prisma.sql`AND e.branch_id = ${branchId}::uuid` : Prisma.empty}
      GROUP BY 1, 2`);
    const out = new Map<string, number[]>();
    for (const r of rows) {
      const arr = out.get(r.category_id) ?? Array<number>(12).fill(0);
      arr[r.m - 1] = num(r.total);
      out.set(r.category_id, arr);
    }
    return out;
  }

  /** Realizado de um ano (padrão: o do orçamento), para "copiar do ano anterior". */
  async actuals(tenantId: string, id: string, year?: number) {
    const b = await this.getOrThrow(tenantId, id);
    const y = year ?? b.year;
    const map = await this.actualsByCategoryMonth(tenantId, y, b.branchId);
    return { year: y, rows: [...map.entries()].map(([categoryId, months]) => ({ categoryId, months })) };
  }

  async tracking(tenantId: string, id: string, costCenterId?: string) {
    const b = await this.getOrThrow(tenantId, id);
    const [lines, actual, cats] = await Promise.all([
      this.prisma.ledgerBudgetLine.findMany({ where: { tenantId, budgetId: id, ...(costCenterId ? { costCenterId } : {}) } }),
      this.actualsByCategoryMonth(tenantId, b.year, b.branchId, costCenterId),
      this.prisma.ledgerCategory.findMany({ where: { tenantId }, select: { id: true, name: true, kind: true, parentId: true } }),
    ]);
    const byId = new Map(cats.map((c) => [c.id, c]));
    const planned = new Map<string, number[]>();
    for (const l of lines) {
      const arr = planned.get(l.categoryId) ?? Array<number>(12).fill(0);
      if (l.month >= 1 && l.month <= 12) arr[l.month - 1] += l.amountCents;
      planned.set(l.categoryId, arr);
    }
    const ids = new Set([...planned.keys(), ...actual.keys()]);
    const rows = [...ids].map((categoryId) => {
      const c = byId.get(categoryId);
      const parent = c?.parentId ? byId.get(c.parentId) : null;
      return {
        categoryId,
        name: c ? (parent ? `${parent.name} › ${c.name}` : c.name) : 'Categoria',
        kind: c?.kind ?? 'EXPENSE',
        budget: planned.get(categoryId) ?? Array<number>(12).fill(0),
        actual: actual.get(categoryId) ?? Array<number>(12).fill(0),
      };
    });
    rows.sort((a, z) => (a.kind === z.kind ? a.name.localeCompare(z.name, 'pt-BR') : a.kind === 'INCOME' ? -1 : 1));
    return {
      budget: { id: b.id, year: b.year, name: b.name, status: b.status.toUpperCase(), branchId: b.branchId },
      costCenterId: costCenterId ?? null,
      rows,
    };
  }
}
