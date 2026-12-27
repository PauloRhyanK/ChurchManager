import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerApprovalStatus, LedgerEntryStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LedgerAccountsService } from '../core/ledger-accounts.service';
import { monthBounds, todayDay } from '../core/ledger-dates';
import type { ClosePeriodDto, ReopenPeriodDto } from './dto/payables.dto';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

type CellState = 'CLOSED' | 'OPEN' | 'FUTURE';

@Injectable()
export class LedgerPeriodClosesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: LedgerAccountsService,
  ) {}

  private async actorName(actorId: string): Promise<string | null> {
    const u = await this.prisma.adminUser.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    return u?.name?.trim() || u?.email || null;
  }

  private current() {
    const t = todayDay();
    return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1 };
  }

  /** Despesas aguardando aprovação da conta, com data (vencimento, senão competência) até o fim do mês. */
  private async pendingDates(tenantId: string, accountId: string | undefined, upTo: Date) {
    const rows = await this.prisma.ledgerEntry.findMany({
      where: {
        tenantId,
        ...(accountId ? { accountId } : {}),
        status: LedgerEntryStatus.OPEN,
        approvalStatus: LedgerApprovalStatus.PENDING,
        OR: [{ dueDate: { lte: upTo } }, { dueDate: null, competenceDate: { lte: upTo } }],
      },
      select: { accountId: true, dueDate: true, competenceDate: true },
    });
    return rows.map((r) => {
      const d = r.dueDate ?? r.competenceDate;
      return { accountId: r.accountId, key: d.getUTCFullYear() * 12 + d.getUTCMonth() };
    });
  }

  /** Grade conta × 12 meses do ano. */
  async grid(tenantId: string, year: number) {
    const cur = this.current();
    const [accounts, closes, pending] = await Promise.all([
      this.prisma.ledgerAccount.findMany({
        where: { tenantId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, kind: true },
      }),
      this.prisma.ledgerPeriodClose.findMany({ where: { tenantId, status: 'CLOSED', year: { lte: year } } }),
      this.pendingDates(tenantId, undefined, monthBounds(year, 12).to),
    ]);
    const closedKey = new Set(closes.map((c) => `${c.accountId}:${c.year}:${c.month}`));
    const closeBy = new Map(closes.filter((c) => c.year === year).map((c) => [`${c.accountId}:${c.month}`, c]));
    return {
      year,
      currentYear: cur.year,
      currentMonth: cur.month,
      accounts: accounts.map((a) => {
        let carry = 0; // pendências em meses ainda não fechados, acumuladas
        const mine = pending.filter((p) => p.accountId === a.id);
        // pendências de meses anteriores ao ano, em meses não fechados
        for (const p of mine) {
          const py = Math.floor(p.key / 12);
          const pm = (p.key % 12) + 1;
          if (py < year && !closedKey.has(`${a.id}:${py}:${pm}`)) carry += 1;
        }
        const months = Array.from({ length: 12 }, (_, i) => {
          const month = i + 1;
          const here = mine.filter((p) => p.key === year * 12 + i).length;
          const close = closeBy.get(`${a.id}:${month}`);
          const future = year > cur.year || (year === cur.year && month > cur.month);
          const state: CellState = close ? 'CLOSED' : future ? 'FUTURE' : 'OPEN';
          if (state !== 'CLOSED') carry += here;
          return {
            month,
            state,
            closingBalanceCents: close?.closingBalanceCents ?? null,
            closedByName: close?.closedByName ?? null,
            closedAt: close?.closedAt?.toISOString() ?? null,
            pendingApprovals: here,
            canClose: state === 'OPEN' && carry === 0,
            blockReason:
              state === 'OPEN' && carry > 0
                ? `${carry} despesa(s) aguardando aprovação até ${MONTHS[i]}.`
                : null,
          };
        });
        return { id: a.id, name: a.name, kind: a.kind, months };
      }),
    };
  }

  async close(tenantId: string, actorId: string, dto: ClosePeriodDto) {
    const cur = this.current();
    if (dto.year > cur.year || (dto.year === cur.year && dto.month > cur.month)) {
      throw new BadRequestException('Não dá para fechar um mês que ainda não começou.');
    }
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id: dto.accountId, tenantId }, select: { id: true, name: true } });
    if (!account) throw new NotFoundException('Conta não encontrada.');
    const existing = await this.prisma.ledgerPeriodClose.findUnique({
      where: { accountId_year_month: { accountId: dto.accountId, year: dto.year, month: dto.month } },
    });
    if (existing?.status === 'CLOSED') throw new ConflictException('Período já está fechado.');
    const { to } = monthBounds(dto.year, dto.month);
    const key = dto.year * 12 + dto.month - 1;
    const closedBefore = await this.prisma.ledgerPeriodClose.findMany({
      where: { tenantId, accountId: dto.accountId, status: 'CLOSED' },
      select: { year: true, month: true },
    });
    const closedSet = new Set(closedBefore.map((c) => c.year * 12 + c.month - 1));
    const blocking = (await this.pendingDates(tenantId, dto.accountId, to)).filter((p) => p.key <= key && !closedSet.has(p.key));
    if (blocking.length) {
      throw new ConflictException(
        `Não dá para fechar ${MONTHS[dto.month - 1]} de ${dto.year}: ${blocking.length} despesa(s) aguardando aprovação. Aprove ou rejeite antes.`,
      );
    }
    const name = await this.actorName(actorId);
    const balance = await this.accounts.balanceOf(tenantId, dto.accountId, to);
    const row = await this.prisma.$transaction(async (tx) => {
      const data = {
        status: 'CLOSED',
        closingBalanceCents: balance,
        closedById: actorId,
        closedByName: name,
        closedAt: new Date(),
        reopenedById: null,
        reopenedByName: null,
        reopenedAt: null,
        note: null,
      };
      const saved = await tx.ledgerPeriodClose.upsert({
        where: { accountId_year_month: { accountId: dto.accountId, year: dto.year, month: dto.month } },
        create: { tenantId, accountId: dto.accountId, year: dto.year, month: dto.month, ...data },
        update: data,
      });
      await this.audit.record(
        {
          tenantId,
          actor: { id: actorId },
          module: 'ledger',
          entityType: 'LedgerPeriodClose',
          entityId: saved.id,
          action: 'CLOSE',
          after: { year: dto.year, month: dto.month, closingBalanceCents: balance },
          meta: { accountId: dto.accountId, accountName: account.name, year: dto.year, month: dto.month },
        },
        tx,
      );
      return saved;
    });
    return { id: row.id, year: dto.year, month: dto.month, closingBalanceCents: balance };
  }

  async reopen(tenantId: string, actorId: string, dto: ReopenPeriodDto) {
    const account = await this.prisma.ledgerAccount.findFirst({ where: { id: dto.accountId, tenantId }, select: { id: true, name: true } });
    if (!account) throw new NotFoundException('Conta não encontrada.');
    const row = await this.prisma.ledgerPeriodClose.findUnique({
      where: { accountId_year_month: { accountId: dto.accountId, year: dto.year, month: dto.month } },
    });
    if (!row || row.tenantId !== tenantId || row.status !== 'CLOSED') throw new ConflictException('Este período não está fechado.');
    const name = await this.actorName(actorId);
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerPeriodClose.update({
        where: { id: row.id },
        data: { status: 'OPEN', reopenedById: actorId, reopenedByName: name, reopenedAt: new Date(), note: dto.reason },
      });
      await this.audit.record(
        {
          tenantId,
          actor: { id: actorId },
          module: 'ledger',
          entityType: 'LedgerPeriodClose',
          entityId: row.id,
          action: 'REOPEN',
          before: { closingBalanceCents: row.closingBalanceCents },
          meta: { accountId: dto.accountId, accountName: account.name, year: dto.year, month: dto.month, reason: dto.reason },
        },
        tx,
      );
    });
    return { id: row.id, year: dto.year, month: dto.month };
  }

  /** Histórico de fechamentos e reaberturas (mais recentes primeiro). */
  async history(tenantId: string, q: { accountId?: string; page?: number; limit?: number }) {
    const page = await this.audit.list({ tenantId, module: 'ledger', entityType: 'LedgerPeriodClose', page: q.page, limit: q.limit, ...(q.accountId ? { meta: { key: 'accountId', equals: q.accountId } } : {}) });
    const items = page.items
      .map((a) => {
        const meta = (a.meta ?? {}) as { accountId?: string; accountName?: string; year?: number; month?: number; reason?: string };
        return {
          id: a.id,
          action: a.action as 'CLOSE' | 'REOPEN',
          accountId: meta.accountId ?? null,
          accountName: meta.accountName ?? null,
          year: meta.year ?? null,
          month: meta.month ?? null,
          reason: meta.reason ?? null,
          actorName: a.actorName,
          closingBalanceCents: ((a.after ?? a.before ?? {}) as { closingBalanceCents?: number }).closingBalanceCents ?? null,
          createdAt: a.createdAt.toISOString(),
        };
      });
    return { ...page, items };
  }
}
