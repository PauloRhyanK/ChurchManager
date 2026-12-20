import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerEntryKind, LedgerEntryStatus, type LedgerAccount, type Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { addDays, fmtDay, monthBounds, parseDay, todayDay } from './ledger-dates';
import type { CreateAccountDto, UpdateAccountDto } from './dto/ledger.dto';

export interface AccountView {
  id: string;
  name: string;
  kind: LedgerAccount['kind'];
  branchId: string | null;
  bankName: string | null;
  agency: string | null;
  accountNumber: string | null;
  pixKey: string | null;
  openingBalanceCents: number;
  openingBalanceDate: string;
  isDefault: boolean;
  active: boolean;
  archived: boolean;
  sortOrder: number;
  /** Saldo atual (todos os lançamentos pagos). */
  balanceCents: number;
}

export interface StatementLine {
  entryId: string;
  date: string;
  description: string;
  kind: LedgerEntryKind;
  /** Com sinal: positivo entra, negativo sai. */
  amountCents: number;
  balanceCents: number;
  counterpartAccountName: string | null;
  categoryName: string | null;
}

export interface StatementView {
  account: { id: string; name: string };
  from: string;
  to: string;
  openingCents: number;
  closingCents: number;
  incomeCents: number;
  expenseCents: number;
  lines: StatementLine[];
}

@Injectable()
export class LedgerAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Movimento (sem o saldo inicial) por conta até a data (inclusive), só lançamentos pagos.
   * Receita soma, despesa e transferência de saída subtraem, transferência de entrada soma.
   */
  async movementByAccount(
    tenantId: string,
    upTo?: Date,
    accountIds?: string[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, number>> {
    const paidAt = upTo ? { lte: upTo } : undefined;
    const base = { tenantId, status: LedgerEntryStatus.PAID, ...(paidAt ? { paidAt } : {}) };
    const [byAccount, byTransferIn] = await Promise.all([
      db.ledgerEntry.groupBy({
        by: ['accountId', 'kind'],
        where: { ...base, ...(accountIds ? { accountId: { in: accountIds } } : {}) },
        _sum: { paidAmountCents: true },
      }),
      db.ledgerEntry.groupBy({
        by: ['transferAccountId'],
        where: {
          ...base,
          kind: LedgerEntryKind.TRANSFER,
          transferAccountId: accountIds ? { in: accountIds } : { not: null },
        },
        _sum: { paidAmountCents: true },
      }),
    ]);
    const out = new Map<string, number>();
    const add = (id: string, v: number) => out.set(id, (out.get(id) ?? 0) + v);
    for (const r of byAccount) {
      const v = r._sum.paidAmountCents ?? 0;
      add(r.accountId, r.kind === LedgerEntryKind.INCOME ? v : -v);
    }
    for (const r of byTransferIn) if (r.transferAccountId) add(r.transferAccountId, r._sum.paidAmountCents ?? 0);
    return out;
  }

  /** Saldo da conta na data (inclusive). Sem data: saldo atual. */
  async balanceOf(
    tenantId: string,
    accountId: string,
    upTo?: Date,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<number> {
    const acc = await db.ledgerAccount.findFirst({ where: { id: accountId, tenantId }, select: { openingBalanceCents: true } });
    if (!acc) throw new NotFoundException('Conta não encontrada.');
    const mov = await this.movementByAccount(tenantId, upTo, [accountId], db);
    return acc.openingBalanceCents + (mov.get(accountId) ?? 0);
  }

  /** Saldos de todas as contas (ativas ou não) na data. Chave = id da conta. */
  async balances(tenantId: string, upTo?: Date): Promise<Map<string, number>> {
    const [accounts, mov] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ where: { tenantId }, select: { id: true, openingBalanceCents: true } }),
      this.movementByAccount(tenantId, upTo),
    ]);
    return new Map(accounts.map((a) => [a.id, a.openingBalanceCents + (mov.get(a.id) ?? 0)]));
  }

  private view(a: LedgerAccount, balance: number): AccountView {
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      branchId: a.branchId,
      bankName: a.bankName,
      agency: a.agency,
      accountNumber: a.accountNumber,
      pixKey: a.pixKey,
      openingBalanceCents: a.openingBalanceCents,
      openingBalanceDate: fmtDay(a.openingBalanceDate) as string,
      isDefault: a.isDefault,
      active: a.active,
      archived: !!a.archivedAt,
      sortOrder: a.sortOrder,
      balanceCents: balance,
    };
  }

  async list(tenantId: string, includeArchived = false) {
    const [rows, balances] = await Promise.all([
      this.prisma.ledgerAccount.findMany({
        where: { tenantId, ...(includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.balances(tenantId),
    ]);
    const items = rows.map((a) => this.view(a, balances.get(a.id) ?? a.openingBalanceCents));
    const totalCents = items.filter((a) => a.active && !a.archived).reduce((s, a) => s + a.balanceCents, 0);
    return { items, totalCents };
  }

  async getOrThrow(tenantId: string, id: string): Promise<LedgerAccount> {
    const acc = await this.prisma.ledgerAccount.findFirst({ where: { id, tenantId } });
    if (!acc) throw new NotFoundException('Conta não encontrada.');
    return acc;
  }

  private async assertBranch(tenantId: string, branchId?: string | null) {
    if (!branchId) return;
    const b = await this.prisma.churchBranch.findFirst({ where: { id: branchId, tenantId }, select: { id: true } });
    if (!b) throw new BadRequestException('Filial não encontrada.');
  }

  async create(tenantId: string, actorId: string, dto: CreateAccountDto): Promise<AccountView> {
    await this.assertBranch(tenantId, dto.branchId);
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.ledgerAccount.updateMany({ where: { tenantId }, data: { isDefault: false } });
      const created = await tx.ledgerAccount.create({
        data: {
          tenantId,
          name: dto.name,
          kind: dto.kind,
          branchId: dto.branchId ?? null,
          bankName: dto.bankName ?? null,
          agency: dto.agency ?? null,
          accountNumber: dto.accountNumber ?? null,
          pixKey: dto.pixKey ?? null,
          openingBalanceCents: dto.openingBalanceCents,
          openingBalanceDate: parseDay(dto.openingBalanceDate),
          isDefault: dto.isDefault ?? false,
          sortOrder: dto.sortOrder ?? 0,
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerAccount', entityId: created.id, action: 'CREATE', after: created },
        tx,
      );
      return created;
    });
    return this.view(row, row.openingBalanceCents);
  }

  async update(tenantId: string, actorId: string, id: string, dto: UpdateAccountDto): Promise<AccountView> {
    const before = await this.getOrThrow(tenantId, id);
    if (dto.branchId !== undefined) await this.assertBranch(tenantId, dto.branchId);
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.ledgerAccount.updateMany({ where: { tenantId, id: { not: id } }, data: { isDefault: false } });
      const updated = await tx.ledgerAccount.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
          ...(dto.bankName !== undefined ? { bankName: dto.bankName } : {}),
          ...(dto.agency !== undefined ? { agency: dto.agency } : {}),
          ...(dto.accountNumber !== undefined ? { accountNumber: dto.accountNumber } : {}),
          ...(dto.pixKey !== undefined ? { pixKey: dto.pixKey } : {}),
          ...(dto.openingBalanceCents !== undefined ? { openingBalanceCents: dto.openingBalanceCents } : {}),
          ...(dto.openingBalanceDate !== undefined ? { openingBalanceDate: parseDay(dto.openingBalanceDate) } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerAccount', entityId: id, action: 'UPDATE', before, after: updated },
        tx,
      );
      return updated;
    });
    return this.view(row, await this.balanceOf(tenantId, id));
  }

  async setArchived(tenantId: string, actorId: string, id: string, archived: boolean): Promise<AccountView> {
    const before = await this.getOrThrow(tenantId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.ledgerAccount.update({
        where: { id },
        data: archived ? { archivedAt: new Date(), isDefault: false } : { archivedAt: null },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerAccount', entityId: id, action: archived ? 'ARCHIVE' : 'RESTORE', before, after: updated },
        tx,
      );
      return updated;
    });
    return this.view(row, await this.balanceOf(tenantId, id));
  }

  async statement(tenantId: string, id: string, fromStr?: string, toStr?: string): Promise<StatementView> {
    const acc = await this.getOrThrow(tenantId, id);
    const now = todayDay();
    const defaults = monthBounds(now.getUTCFullYear(), now.getUTCMonth() + 1);
    const from = fromStr ? parseDay(fromStr) : defaults.from;
    const to = toStr ? parseDay(toStr) : defaults.to;
    if (from > to) throw new BadRequestException('A data inicial deve ser anterior à final.');
    const opening = await this.balanceOf(tenantId, id, addDays(from, -1));
    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        tenantId,
        status: LedgerEntryStatus.PAID,
        paidAt: { gte: from, lte: to },
        OR: [{ accountId: id }, { transferAccountId: id }],
      },
      orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
      include: {
        category: { select: { name: true } },
        account: { select: { name: true } },
        transferAccount: { select: { name: true } },
      },
    });
    let running = opening;
    let income = 0;
    let expense = 0;
    const lines: StatementLine[] = entries.map((e) => {
      const value = e.paidAmountCents ?? e.amountCents;
      const incoming = e.kind === LedgerEntryKind.INCOME || (e.kind === LedgerEntryKind.TRANSFER && e.transferAccountId === id);
      const signed = incoming ? value : -value;
      running += signed;
      if (incoming) income += value;
      else expense += value;
      return {
        entryId: e.id,
        date: fmtDay(e.paidAt) as string,
        description: e.description,
        kind: e.kind,
        amountCents: signed,
        balanceCents: running,
        counterpartAccountName:
          e.kind === LedgerEntryKind.TRANSFER ? (e.accountId === id ? e.transferAccount?.name : e.account.name) ?? null : null,
        categoryName: e.category?.name ?? null,
      };
    });
    return {
      account: { id: acc.id, name: acc.name },
      from: fmtDay(from) as string,
      to: fmtDay(to) as string,
      openingCents: opening,
      closingCents: running,
      incomeCents: income,
      expenseCents: expense,
      lines,
    };
  }
}
