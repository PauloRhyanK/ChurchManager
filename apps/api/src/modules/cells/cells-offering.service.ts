import { BadRequestException, HttpException, Injectable, Logger } from '@nestjs/common';
import { LedgerEntryStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth-user';
import { LedgerEntriesService } from '../ledger/core/ledger-entries.service';
import { LedgerSettingsService } from '../ledger/core/ledger-settings.service';
import { CellsScopeService } from './cells-scope.service';
import { MODULE, dayStr } from './cells.shared';
import { PutCellSettingsDto } from './dto/cells-extra.dto';

export type LedgerSyncResult = {
  status: 'NONE' | 'SYNCED' | 'NOT_CONFIGURED' | 'FAILED';
  message: string | null;
  ledgerEntryId: string | null;
};

type MeetingForLedger = { id: string; cellId: string; date: Date; canceled: boolean; offeringCents: number; ledgerEntryId: string | null };

const brDate = (iso: string) => iso.split('-').reverse().join('/');

/** Oferta da reunião → lançamento de entrada pago no livro-caixa (`source CELL`, `sourceRef` = id da reunião). */
@Injectable()
export class CellsOfferingService {
  private readonly log = new Logger(CellsOfferingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scope: CellsScopeService,
    private readonly entries: LedgerEntriesService,
    private readonly ledgerSettings: LedgerSettingsService,
  ) {}

  // ----- configurações -----

  async getSettings(tenantId: string) {
    const row = await this.prisma.cellSettings.findUnique({ where: { tenantId } });
    return {
      offeringAccountId: row?.offeringAccountId ?? null,
      offeringCategoryId: row?.offeringCategoryId ?? null,
      offeringCostCenterId: row?.offeringCostCenterId ?? null,
    };
  }

  /** Listas para os selects: contas, categorias de receita e centros de custo. */
  async settingsOptions(tenantId: string) {
    const [accounts, categories, costCenters, defaultCategory] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ where: { tenantId, active: true, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, isDefault: true } }),
      this.prisma.ledgerCategory.findMany({ where: { tenantId, kind: 'INCOME', active: true, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, systemKey: true, parentId: true } }),
      this.prisma.ledgerCostCenter.findMany({ where: { tenantId, active: true, archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.ledgerCategory.findFirst({ where: { tenantId, systemKey: 'income.offerings.cells' }, select: { id: true } }),
    ]);
    return { accounts, categories, costCenters, defaultCategoryId: defaultCategory?.id ?? null };
  }

  async putSettings(user: AuthUser, dto: PutCellSettingsDto) {
    this.scope.assertManager(await this.scope.of(user));
    const tenantId = user.tenantId;
    if (dto.offeringAccountId) {
      const a = await this.prisma.ledgerAccount.findFirst({ where: { id: dto.offeringAccountId, tenantId, archivedAt: null }, select: { id: true } });
      if (!a) throw new BadRequestException('Conta não encontrada.');
    }
    if (dto.offeringCategoryId) {
      const c = await this.prisma.ledgerCategory.findFirst({ where: { id: dto.offeringCategoryId, tenantId, kind: 'INCOME' }, select: { id: true } });
      if (!c) throw new BadRequestException('Categoria de receita não encontrada.');
    }
    if (dto.offeringCostCenterId) {
      const c = await this.prisma.ledgerCostCenter.findFirst({ where: { id: dto.offeringCostCenterId, tenantId }, select: { id: true } });
      if (!c) throw new BadRequestException('Centro de custo não encontrado.');
    }
    const data = {
      offeringAccountId: dto.offeringAccountId ?? null,
      offeringCategoryId: dto.offeringCategoryId ?? null,
      offeringCostCenterId: dto.offeringCostCenterId ?? null,
    };
    const before = await this.getSettings(tenantId);
    await this.prisma.$transaction(async (tx) => {
      await tx.cellSettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
      await this.audit.record(
        { tenantId, actor: { id: user.userId }, module: MODULE, entityType: 'CellSettings', entityId: tenantId, action: 'UPDATE', before, after: data },
        tx,
      );
    });
    return this.getSettings(tenantId);
  }

  private async resolve(tenantId: string) {
    const s = await this.getSettings(tenantId);
    let categoryId = s.offeringCategoryId;
    if (!categoryId) {
      const cells = await this.prisma.ledgerCategory.findFirst({ where: { tenantId, systemKey: 'income.offerings.cells', active: true }, select: { id: true } });
      categoryId = cells?.id ?? (await this.ledgerSettings.get(tenantId)).offeringCategoryId ?? null;
    }
    return { accountId: s.offeringAccountId, categoryId, costCenterId: s.offeringCostCenterId };
  }

  // ----- sincronização -----

  private async cancelEntry(user: AuthUser, entryId: string, reason: string) {
    const e = await this.prisma.ledgerEntry.findFirst({ where: { id: entryId, tenantId: user.tenantId }, select: { status: true } });
    if (!e || e.status === LedgerEntryStatus.CANCELED) return;
    await this.entries.cancel(user.tenantId, user.userId, entryId, { reason });
  }

  /**
   * Deixa o livro-caixa igual à reunião: cria, troca (cancela e lança de novo) ou cancela o lançamento.
   * Nunca lança erro por causa do Financeiro (período fechado etc.): devolve a mensagem para a tela mostrar.
   */
  async sync(user: AuthUser, cell: { id: string; name: string; branchId: string | null }, meeting: MeetingForLedger): Promise<LedgerSyncResult> {
    const tenantId = user.tenantId;
    const amount = meeting.canceled ? 0 : meeting.offeringCents;
    const date = dayStr(meeting.date) as string;
    try {
      const existing = meeting.ledgerEntryId
        ? await this.prisma.ledgerEntry.findFirst({ where: { id: meeting.ledgerEntryId, tenantId } })
        : null;
      const live = existing && existing.status !== LedgerEntryStatus.CANCELED ? existing : null;
      if (!amount) {
        if (live) await this.cancelEntry(user, live.id, 'Oferta removida da frequência da célula.');
        if (meeting.ledgerEntryId) await this.prisma.cellMeeting.update({ where: { id: meeting.id }, data: { ledgerEntryId: null } });
        return { status: 'NONE', message: null, ledgerEntryId: null };
      }
      const cfg = await this.resolve(tenantId);
      if (!cfg.accountId || !cfg.categoryId) {
        return {
          status: 'NOT_CONFIGURED',
          message: 'A oferta foi salva na frequência, mas não foi ao Financeiro: escolha a conta em Células › Configurações.',
          ledgerEntryId: meeting.ledgerEntryId,
        };
      }
      if (live && live.amountCents === amount && live.accountId === cfg.accountId && dayStr(live.competenceDate) === date) {
        return { status: 'SYNCED', message: null, ledgerEntryId: live.id };
      }
      if (live) await this.cancelEntry(user, live.id, 'Oferta corrigida na frequência da célula.');
      // O cancelado guarda o histórico; libera a referência para o novo lançamento usar o id da reunião.
      await this.prisma.ledgerEntry.updateMany({
        where: { tenantId, source: 'CELL', sourceRef: meeting.id, status: LedgerEntryStatus.CANCELED },
        data: { sourceRef: `${meeting.id}~${Date.now()}` },
      });
      const res = await this.entries.createSystemEntry(
        tenantId,
        {
          kind: 'INCOME',
          source: 'CELL',
          sourceRef: meeting.id,
          description: `Oferta da célula ${cell.name} — ${brDate(date)}`,
          amountCents: amount,
          competenceDate: date,
          accountId: cfg.accountId,
          categoryId: cfg.categoryId,
          paymentMethod: 'CASH',
          branchId: cell.branchId,
          splits: cfg.costCenterId ? [{ costCenterId: cfg.costCenterId, amountCents: amount }] : [],
          paid: { paidAt: date, paymentMethod: 'CASH' },
        },
        { id: user.userId },
      );
      await this.prisma.cellMeeting.update({ where: { id: meeting.id }, data: { ledgerEntryId: res.id } });
      return { status: 'SYNCED', message: null, ledgerEntryId: res.id };
    } catch (e) {
      if (e instanceof HttpException) {
        const msg = e.message || 'O Financeiro recusou o lançamento.';
        return { status: 'FAILED', message: `A frequência foi salva, mas a oferta não foi ao Financeiro: ${msg}`, ledgerEntryId: meeting.ledgerEntryId };
      }
      this.log.error(`Falha ao lançar a oferta da reunião ${meeting.id}`, e instanceof Error ? e.stack : String(e));
      return { status: 'FAILED', message: 'A frequência foi salva, mas não foi possível lançar a oferta no Financeiro. Tente salvar de novo.', ledgerEntryId: meeting.ledgerEntryId };
    }
  }

  /** Reunião excluída: cancela o lançamento antes. Se o período estiver fechado, o erro (409) sobe e a reunião fica. */
  async cancelForMeeting(user: AuthUser, meeting: { ledgerEntryId: string | null }) {
    if (!meeting.ledgerEntryId) return;
    await this.cancelEntry(user, meeting.ledgerEntryId, 'Reunião da célula excluída.');
  }
}
