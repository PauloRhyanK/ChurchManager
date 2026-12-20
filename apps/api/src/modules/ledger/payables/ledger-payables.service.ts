import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerApprovalStatus, LedgerEntryKind, LedgerEntryStatus, type Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { addDays, fmtDay, parseDay, todayDay } from '../core/ledger-dates';
import { LedgerEntriesService } from '../core/ledger-entries.service';
import type { AgendaQueryDto } from './dto/payables.dto';

const AGENDA_LIMIT = 500;

@Injectable()
export class LedgerPayablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entries: LedgerEntriesService,
  ) {}

  private async actorName(actorId: string): Promise<string | null> {
    const u = await this.prisma.adminUser.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    return u?.name?.trim() || u?.email || null;
  }

  /** Agenda por aba. Vencimento nulo não aparece (sem data não há agenda). */
  async agenda(tenantId: string, q: AgendaQueryDto) {
    const today = todayDay();
    const from = q.from ? parseDay(q.from) : undefined;
    const to = q.to ? parseDay(q.to) : undefined;
    const range = (extra: Prisma.DateTimeNullableFilter = {}): Prisma.DateTimeNullableFilter => ({
      ...extra,
      ...(from ? { gte: from } : {}),
      ...(to ? { lte: to } : {}),
    });
    const where: Prisma.LedgerEntryWhereInput = {
      tenantId,
      kind: { not: LedgerEntryKind.TRANSFER },
      ...(q.accountId ? { accountId: q.accountId } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.costCenterId ? { splits: { some: { costCenterId: q.costCenterId } } } : {}),
      ...(q.contactId ? { contactId: q.contactId } : {}),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.q
        ? {
            OR: [
              { description: { contains: q.q, mode: 'insensitive' } },
              { contact: { name: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    let orderBy: Prisma.LedgerEntryOrderByWithRelationInput[] = [{ dueDate: 'asc' }, { createdAt: 'asc' }];
    if (q.tab === 'payable' || q.tab === 'receivable') {
      where.kind = q.tab === 'payable' ? LedgerEntryKind.EXPENSE : LedgerEntryKind.INCOME;
      where.status = LedgerEntryStatus.OPEN;
      where.dueDate = from || to ? range() : { not: null };
    } else if (q.tab === 'overdue') {
      where.status = LedgerEntryStatus.OPEN;
      where.dueDate = range({ lt: today });
    } else {
      where.status = LedgerEntryStatus.PAID;
      where.paidAt = from || to ? range() : { gte: addDays(today, -30) };
      orderBy = [{ paidAt: 'desc' }, { createdAt: 'desc' }];
    }
    const items = await this.entries.listViews(where, orderBy, AGENDA_LIMIT + 1);
    const truncated = items.length > AGENDA_LIMIT;
    if (truncated) items.pop();
    const totalCents = items.reduce((s, e) => s + (e.status === 'PAID' && e.paidAmountCents != null ? e.paidAmountCents : e.amountCents), 0);
    return { items, count: items.length, totalCents, truncated, today: fmtDay(today) };
  }

  /** Números para o selo do painel. */
  async summary(tenantId: string) {
    const today = todayDay();
    const in7 = addDays(today, 7);
    const open = { tenantId, status: LedgerEntryStatus.OPEN, kind: { not: LedgerEntryKind.TRANSFER } } satisfies Prisma.LedgerEntryWhereInput;
    const bucket = async (dueDate: Prisma.DateTimeNullableFilter) => {
      const groups = await this.prisma.ledgerEntry.groupBy({
        by: ['kind'],
        where: { ...open, dueDate },
        _sum: { amountCents: true },
        _count: { _all: true },
      });
      const pick = (kind: LedgerEntryKind) => {
        const g = groups.find((x) => x.kind === kind);
        return { count: g?._count._all ?? 0, amountCents: g?._sum.amountCents ?? 0 };
      };
      return { expense: pick('EXPENSE'), income: pick('INCOME') };
    };
    const [dueToday, next7, overdue, pending] = await Promise.all([
      bucket({ equals: today }),
      bucket({ gt: today, lte: in7 }),
      bucket({ lt: today }),
      this.prisma.ledgerEntry.aggregate({
        where: { tenantId, status: LedgerEntryStatus.OPEN, approvalStatus: LedgerApprovalStatus.PENDING },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
    ]);
    return {
      today: fmtDay(today),
      dueToday,
      next7,
      overdue,
      toApprove: { count: pending._count._all, amountCents: pending._sum.amountCents ?? 0 },
    };
  }

  /* ───────────── Aprovação ───────────── */

  async pendingApprovals(tenantId: string) {
    const items = await this.entries.listViews(
      { tenantId, kind: LedgerEntryKind.EXPENSE, status: LedgerEntryStatus.OPEN, approvalStatus: LedgerApprovalStatus.PENDING },
      [{ createdAt: 'asc' }],
      AGENDA_LIMIT,
    );
    return { items, count: items.length, totalCents: items.reduce((s, e) => s + e.amountCents, 0) };
  }

  private async decide(tenantId: string, actorId: string, id: string, approve: boolean, reason?: string) {
    const name = await this.actorName(actorId);
    await this.prisma.$transaction(async (tx) => {
      const e = await tx.ledgerEntry.findFirst({
        where: { id, tenantId },
        select: { id: true, kind: true, status: true, approvalStatus: true, amountCents: true, description: true },
      });
      if (!e) throw new NotFoundException('Lançamento não encontrado.');
      if (e.kind !== 'EXPENSE' || e.status !== 'OPEN' || e.approvalStatus !== 'PENDING') {
        throw new ConflictException('Esta despesa não está aguardando aprovação.');
      }
      const next = approve ? LedgerApprovalStatus.APPROVED : LedgerApprovalStatus.REJECTED;
      await tx.ledgerEntry.update({
        where: { id },
        data: {
          approvalStatus: next,
          approvedById: actorId,
          approvedByName: name,
          approvedAt: new Date(),
          approvalNote: approve ? null : (reason ?? null),
        },
      });
      await this.audit.record(
        {
          tenantId,
          actor: { id: actorId },
          module: 'ledger',
          entityType: 'LedgerEntry',
          entityId: id,
          action: approve ? 'APPROVE' : 'REJECT',
          before: { approvalStatus: e.approvalStatus },
          after: { approvalStatus: next },
          meta: { amountCents: e.amountCents, description: e.description, ...(reason ? { reason } : {}) },
        },
        tx,
      );
    });
    return this.entries.get(tenantId, id);
  }

  approve(tenantId: string, actorId: string, id: string) {
    return this.decide(tenantId, actorId, id, true);
  }

  reject(tenantId: string, actorId: string, id: string, reason: string) {
    return this.decide(tenantId, actorId, id, false, reason);
  }
}
