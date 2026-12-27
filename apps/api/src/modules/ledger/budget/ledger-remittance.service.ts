import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LedgerCategoriesService } from '../core/ledger-categories.service';
import { fmtDay, monthBounds } from '../core/ledger-dates';
import { LedgerEntriesService } from '../core/ledger-entries.service';
import type { GenerateRemittanceDto, PutRemittanceConfigDto } from './dto/budget.dto';

export const REMITTANCE_SYSTEM_KEY = 'expense.remittance';
const TITHE_KEY = 'income.tithes';
const OFFERING_KEY = 'income.offerings';
const num = (v: unknown) => Number(v ?? 0);

/** Repasse para a sede ou convenção: percentual sobre a base de receitas do mês, comparado ao que já foi pago. */
@Injectable()
export class LedgerRemittanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: LedgerCategoriesService,
    private readonly entries: LedgerEntriesService,
    private readonly audit: AuditService,
  ) {}

  private async settings(tenantId: string) {
    const s = await this.prisma.ledgerSettings.findUnique({
      where: { tenantId },
      select: { remittancePercentBps: true, remittanceCategoryIds: true, titheCategoryId: true, offeringCategoryId: true },
    });
    return s ?? { remittancePercentBps: null, remittanceCategoryIds: [] as string[], titheCategoryId: null, offeringCategoryId: null };
  }

  /** Categorias da base: as escolhidas ou, por padrão, dízimos e ofertas. Inclui as subcategorias. */
  private async baseCategoryIds(tenantId: string, s: Awaited<ReturnType<LedgerRemittanceService['settings']>>) {
    let chosen = s.remittanceCategoryIds;
    if (!chosen.length) {
      // Sem escolha em Geral, valem as do plano padrão, como na tela de dízimos e ofertas.
      const tithe = s.titheCategoryId ?? (await this.categories.findBySystemKey(tenantId, TITHE_KEY))?.id;
      const offering = s.offeringCategoryId ?? (await this.categories.findBySystemKey(tenantId, OFFERING_KEY))?.id;
      chosen = [tithe, offering].filter((x): x is string => !!x);
    }
    if (!chosen.length) return { chosen, all: [] as string[] };
    const kids = await this.prisma.ledgerCategory.findMany({ where: { tenantId, parentId: { in: chosen } }, select: { id: true } });
    return { chosen, all: [...new Set([...chosen, ...kids.map((k) => k.id)])] };
  }

  async getConfig(tenantId: string) {
    const s = await this.settings(tenantId);
    const base = await this.baseCategoryIds(tenantId, s);
    return {
      percentBps: s.remittancePercentBps,
      categoryIds: s.remittanceCategoryIds,
      /** Categorias efetivamente usadas (a escolha ou o padrão dízimos e ofertas). */
      effectiveCategoryIds: base.chosen,
      isDefault: s.remittanceCategoryIds.length === 0,
    };
  }

  async putConfig(tenantId: string, actorId: string, dto: PutRemittanceConfigDto) {
    const ids = [...new Set(dto.categoryIds)];
    if (ids.length) {
      const found = await this.prisma.ledgerCategory.count({ where: { tenantId, id: { in: ids }, kind: 'INCOME' } });
      if (found !== ids.length) throw new BadRequestException('Escolha apenas categorias de receita do plano de contas.');
    }
    const before = await this.getConfig(tenantId);
    const percent = dto.percentBps === undefined ? before.percentBps : dto.percentBps;
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerSettings.upsert({
        where: { tenantId },
        create: { tenantId, remittancePercentBps: percent, remittanceCategoryIds: ids },
        update: { remittancePercentBps: percent, remittanceCategoryIds: ids },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerSettings', entityId: tenantId, action: 'UPDATE', before: { remittance: before }, after: { remittance: { percentBps: percent, categoryIds: ids } } },
        tx,
      );
    });
    return this.getConfig(tenantId);
  }

  private ref(month: string, branchId: string | null) {
    return `remittance:${month}:${branchId ?? 'all'}`;
  }

  /** Relatório do mês: por filial (quando houver) e total. A base é o que entrou no caixa no mês (baixa na data de pagamento). */
  async report(tenantId: string, month: string) {
    const [y, m] = month.split('-').map(Number);
    const { from, to } = monthBounds(y, m);
    const s = await this.settings(tenantId);
    const base = await this.baseCategoryIds(tenantId, s);
    const cat = await this.categories.findBySystemKey(tenantId, REMITTANCE_SYSTEM_KEY);
    const fromS = fmtDay(from)!;
    const toS = fmtDay(to)!;

    const baseRows = base.all.length
      ? await this.prisma.$queryRaw<{ branch_id: string | null; total: bigint | null }[]>(Prisma.sql`
          SELECT e.branch_id, SUM(e.paid_amount_cents) AS total
          FROM ledger_entries e
          WHERE e.tenant_id = ${tenantId}::uuid AND e.status = 'PAID' AND e.kind = 'INCOME'
            AND e.paid_at BETWEEN ${fromS}::date AND ${toS}::date
            AND e.category_id IN (${Prisma.join(base.all.map((id) => Prisma.sql`${id}::uuid`))})
          GROUP BY 1`)
      : [];
    const payRows = cat
      ? await this.prisma.$queryRaw<{ branch_id: string | null; status: string; total: bigint | null }[]>(Prisma.sql`
          SELECT e.branch_id, e.status::text AS status,
                 SUM(CASE WHEN e.status = 'PAID' THEN e.paid_amount_cents ELSE e.amount_cents END) AS total
          FROM ledger_entries e
          WHERE e.tenant_id = ${tenantId}::uuid AND e.kind = 'EXPENSE' AND e.status <> 'CANCELED'
            AND e.category_id = ${cat.id}::uuid
            AND e.competence_date BETWEEN ${fromS}::date AND ${toS}::date
          GROUP BY 1, 2`)
      : [];
    const generated = await this.prisma.ledgerEntry.findMany({
      where: { tenantId, source: 'IMPORT', sourceRef: { startsWith: `remittance:${month}:` }, status: { not: 'CANCELED' } },
      select: { id: true, sourceRef: true, status: true, amountCents: true, dueDate: true },
    });

    const branches = await this.prisma.churchBranch.findMany({ where: { tenantId }, select: { id: true, name: true } });
    const bname = new Map(branches.map((b) => [b.id, b.name]));
    const branchKeys = new Set<string | null>();
    for (const r of baseRows) branchKeys.add(r.branch_id);
    for (const r of payRows) branchKeys.add(r.branch_id);
    const hasBranches = [...branchKeys].some((k) => k !== null);
    const bps = s.remittancePercentBps ?? 0;

    const build = (branchId: string | null | 'total') => {
      const match = (id: string | null) => branchId === 'total' || id === branchId;
      const baseCents = baseRows.filter((r) => match(r.branch_id)).reduce((a, r) => a + num(r.total), 0);
      const paidCents = payRows.filter((r) => r.status === 'PAID' && match(r.branch_id)).reduce((a, r) => a + num(r.total), 0);
      const openCents = payRows.filter((r) => r.status === 'OPEN' && match(r.branch_id)).reduce((a, r) => a + num(r.total), 0);
      const dueCents = Math.round((baseCents * bps) / 10_000);
      const ref = this.ref(month, branchId === 'total' ? null : branchId);
      const g = generated.find((x) => x.sourceRef === ref) ?? null;
      return {
        branchId: branchId === 'total' ? null : branchId,
        branchName: branchId === 'total' ? 'Total da igreja' : branchId === null ? 'Sem filial' : (bname.get(branchId) ?? 'Filial'),
        baseCents,
        dueCents,
        paidCents,
        openCents,
        balanceCents: dueCents - paidCents - openCents,
        generated: g ? { entryId: g.id, status: g.status, amountCents: g.amountCents, dueDate: fmtDay(g.dueDate) } : null,
      };
    };
    const rows = hasBranches ? [...branchKeys].map((k) => build(k)).sort((a, z) => z.baseCents - a.baseCents) : [];
    return {
      month,
      percentBps: s.remittancePercentBps,
      categoryIds: base.chosen,
      configured: s.remittancePercentBps != null && base.all.length > 0,
      hasCategory: !!cat,
      hasBranches,
      total: build('total'),
      rows,
    };
  }

  /** Gera o lançamento a pagar do saldo do mês. Idempotente por `remittance:AAAA-MM:<filial|all>`. */
  async generate(tenantId: string, actorId: string, dto: GenerateRemittanceDto) {
    const report = await this.report(tenantId, dto.month);
    if (!report.configured) throw new BadRequestException('Configure o percentual e as categorias do repasse antes de gerar.');
    const cat = await this.categories.findBySystemKey(tenantId, REMITTANCE_SYSTEM_KEY);
    if (!cat) throw new BadRequestException('Categoria "Convenção ou sede" não existe: aplique o plano de contas padrão.');
    const branchId = dto.branchId ?? null;
    const row = branchId === null ? report.total : report.rows.find((r) => r.branchId === branchId);
    if (!row) throw new BadRequestException('Não há base de repasse para essa filial no mês.');
    // Não gera o total junto com as filiais (nem o contrário): o repasse seria cobrado duas vezes.
    const clash = await this.prisma.ledgerEntry.findFirst({
      where: {
        tenantId,
        source: 'IMPORT',
        status: { not: 'CANCELED' },
        sourceRef: branchId === null ? { startsWith: `remittance:${dto.month}:`, not: this.ref(dto.month, null) } : this.ref(dto.month, null),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Já existe repasse gerado para este mês em outro recorte (total ou por filial).');
    const existing = row.generated;
    if (existing) return { entryId: existing.entryId, created: false };
    // Gerado e cancelado antes: o cancelado fica no histórico e a referência volta a valer para o novo.
    await this.entries.releaseCanceledRef(tenantId, 'IMPORT', this.ref(dto.month, branchId));
    const amount = row.balanceCents;
    if (amount <= 0) throw new BadRequestException('Não há saldo de repasse a pagar neste mês.');
    const [y, m] = dto.month.split('-').map(Number);
    const { to } = monthBounds(y, m);
    const due = dto.dueDate ?? fmtDay(new Date(Date.UTC(y, m, 10)))!;
    const out = await this.entries.createSystemEntry(
      tenantId,
      {
        kind: 'EXPENSE',
        source: 'IMPORT',
        sourceRef: this.ref(dto.month, branchId),
        description: `Repasse ${String(m).padStart(2, '0')}/${y}${branchId ? ` - ${row.branchName}` : ''}`,
        amountCents: amount,
        competenceDate: fmtDay(to)!,
        dueDate: due,
        accountId: dto.accountId,
        categoryId: cat.id,
        branchId,
        notes: `${(report.percentBps ?? 0) / 100}% sobre base de ${(row.baseCents / 100).toFixed(2).replace('.', ',')}`,
      },
      { id: actorId },
    );
    return { entryId: out.id, created: out.created };
  }
}
