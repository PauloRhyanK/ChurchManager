import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  LedgerApprovalStatus,
  LedgerEntryKind,
  LedgerEntrySource,
  LedgerEntryStatus,
  LedgerPaymentMethod,
  LedgerRecurrenceFrequency,
  Prisma,
} from '@prisma/client';
import { pageArgs, toPaged, type Paged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LedgerAttachmentsService } from './ledger-attachments.service';
import { addDays, addMonths, fmtDay, parseDay, todayDay } from './ledger-dates';
import { LedgerPeriodService } from './ledger-period.service';
import { LedgerSettingsService, type LedgerSettingsView } from './ledger-settings.service';
import type {
  BulkPayDto,
  CancelEntryDto,
  CreateEntryDto,
  CreateTransferDto,
  ListEntriesQueryDto,
  PayEntryDto,
  UpdateEntryDto,
  UpdateRecurrenceDto,
} from './dto/ledger.dto';

type Db = Prisma.TransactionClient;

const ENTRY_INCLUDE = {
  account: { select: { name: true } },
  transferAccount: { select: { name: true } },
  category: { select: { name: true } },
  contact: { select: { name: true } },
  splits: { include: { costCenter: { select: { name: true } } } },
  _count: { select: { attachments: true } },
} satisfies Prisma.LedgerEntryInclude;

type EntryRow = Prisma.LedgerEntryGetPayload<{ include: typeof ENTRY_INCLUDE }>;

export interface EntryView {
  id: string;
  kind: LedgerEntryKind;
  status: LedgerEntryStatus;
  description: string;
  amountCents: number;
  interestCents: number;
  fineCents: number;
  discountCents: number;
  paidAmountCents: number | null;
  competenceDate: string;
  dueDate: string | null;
  paidAt: string | null;
  accountId: string;
  accountName: string;
  transferAccountId: string | null;
  transferAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  paymentMethod: LedgerPaymentMethod | null;
  contactId: string | null;
  contactName: string | null;
  memberId: string | null;
  branchId: string | null;
  documentNumber: string | null;
  notes: string | null;
  source: LedgerEntrySource;
  recurrenceId: string | null;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
  approvalStatus: LedgerApprovalStatus;
  approvalNote: string | null;
  cancelReason: string | null;
  reconciled: boolean;
  attachmentCount: number;
  splits: { costCenterId: string; costCenterName: string; amountCents: number }[];
  createdByName: string | null;
  createdAt: string;
}

export interface SystemEntryInput {
  kind: 'INCOME' | 'EXPENSE';
  source: Exclude<LedgerEntrySource, 'MANUAL' | 'RECURRENCE'>;
  /** Id de origem; junto com `source` garante idempotência. */
  sourceRef: string;
  description: string;
  amountCents: number;
  competenceDate: string;
  dueDate?: string | null;
  accountId: string;
  categoryId: string;
  paymentMethod?: LedgerPaymentMethod | null;
  contactId?: string | null;
  memberId?: string | null;
  branchId?: string | null;
  documentNumber?: string | null;
  notes?: string | null;
  cashCountId?: string | null;
  splits?: { costCenterId: string; amountCents: number }[];
  /** Já nasce pago. */
  paid?: { paidAt: string; paymentMethod?: LedgerPaymentMethod; interestCents?: number; fineCents?: number; discountCents?: number };
}

interface BuiltEntry {
  kind: LedgerEntryKind;
  description: string;
  amountCents: number;
  competenceDate: Date;
  dueDate: Date | null;
  accountId: string;
  categoryId: string;
  paymentMethod: LedgerPaymentMethod | null;
  contactId: string | null;
  memberId: string | null;
  branchId: string | null;
  documentNumber: string | null;
  notes: string | null;
  splits: { costCenterId: string; amountCents: number }[];
}

interface RecurrenceTemplate {
  description: string;
  accountId: string;
  categoryId: string;
  paymentMethod: LedgerPaymentMethod | null;
  contactId: string | null;
  memberId: string | null;
  branchId: string | null;
  documentNumber: string | null;
  notes: string | null;
  splits: { costCenterId: string; amountCents: number }[];
  competenceStart: string;
  dueStart: string | null;
}

const FREQ_MONTHS: Partial<Record<LedgerRecurrenceFrequency, number>> = {
  MONTHLY: 1,
  BIMONTHLY: 2,
  QUARTERLY: 3,
  SEMIANNUAL: 6,
  YEARLY: 12,
};

function stepDate(start: Date, freq: LedgerRecurrenceFrequency, i: number): Date {
  if (freq === 'WEEKLY') return addDays(start, 7 * i);
  if (freq === 'BIWEEKLY') return addDays(start, 14 * i);
  return addMonths(start, (FREQ_MONTHS[freq] ?? 1) * i);
}

/** Divide `total` em `n` partes inteiras; a sobra de centavos vai para a última. */
function splitEvenly(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const parts = Array<number>(n).fill(base);
  parts[n - 1] += total - base * n;
  return parts;
}

const AUTOMATIC_LOCKED_FIELDS = ['description', 'amountCents', 'accountId'] as const;

@Injectable()
export class LedgerEntriesService {
  private readonly logger = new Logger(LedgerEntriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly period: LedgerPeriodService,
    private readonly settings: LedgerSettingsService,
    private readonly attachments: LedgerAttachmentsService,
  ) {}

  /* ───────────── Leitura ───────────── */

  private view(e: EntryRow): EntryView {
    return {
      id: e.id,
      kind: e.kind,
      status: e.status,
      description: e.description,
      amountCents: e.amountCents,
      interestCents: e.interestCents,
      fineCents: e.fineCents,
      discountCents: e.discountCents,
      paidAmountCents: e.paidAmountCents,
      competenceDate: fmtDay(e.competenceDate) as string,
      dueDate: fmtDay(e.dueDate),
      paidAt: fmtDay(e.paidAt),
      accountId: e.accountId,
      accountName: e.account.name,
      transferAccountId: e.transferAccountId,
      transferAccountName: e.transferAccount?.name ?? null,
      categoryId: e.categoryId,
      categoryName: e.category?.name ?? null,
      paymentMethod: e.paymentMethod,
      contactId: e.contactId,
      contactName: e.contact?.name ?? null,
      memberId: e.memberId,
      branchId: e.branchId,
      documentNumber: e.documentNumber,
      notes: e.notes,
      source: e.source,
      recurrenceId: e.recurrenceId,
      installmentGroupId: e.installmentGroupId,
      installmentNumber: e.installmentNumber,
      installmentTotal: e.installmentTotal,
      approvalStatus: e.approvalStatus,
      approvalNote: e.approvalNote,
      cancelReason: e.cancelReason,
      reconciled: !!e.reconciledAt,
      attachmentCount: e._count.attachments,
      splits: e.splits.map((s) => ({ costCenterId: s.costCenterId, costCenterName: s.costCenter.name, amountCents: s.amountCents })),
      createdByName: e.createdByName,
      createdAt: e.createdAt.toISOString(),
    };
  }

  private buildWhere(tenantId: string, q: ListEntriesQueryDto): Prisma.LedgerEntryWhereInput {
    const field = q.dateField === 'due' ? 'dueDate' : q.dateField === 'paid' ? 'paidAt' : 'competenceDate';
    const range: Prisma.DateTimeFilter | undefined =
      q.from || q.to ? { ...(q.from ? { gte: parseDay(q.from) } : {}), ...(q.to ? { lte: parseDay(q.to) } : {}) } : undefined;
    const and: Prisma.LedgerEntryWhereInput[] = [];
    if (q.accountId) and.push({ OR: [{ accountId: q.accountId }, { transferAccountId: q.accountId }] });
    if (q.q) {
      and.push({
        OR: [
          { description: { contains: q.q, mode: 'insensitive' } },
          { documentNumber: { contains: q.q, mode: 'insensitive' } },
          { contact: { name: { contains: q.q, mode: 'insensitive' } } },
        ],
      });
    }
    return {
      tenantId,
      ...(range ? { [field]: range } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.costCenterId ? { splits: { some: { costCenterId: q.costCenterId } } } : {}),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.memberId ? { memberId: q.memberId } : {}),
      ...(q.contactId ? { contactId: q.contactId } : {}),
      ...(q.source ? { source: q.source } : {}),
      ...(q.approvalStatus ? { approvalStatus: q.approvalStatus } : {}),
      ...(and.length ? { AND: and } : {}),
    };
  }

  async list(tenantId: string, q: ListEntriesQueryDto) {
    await this.extendRecurrences(tenantId).catch((err) => this.logger.warn(`Recorrências: ${String(err)}`));
    const where = this.buildWhere(tenantId, q);
    const field = q.dateField === 'due' ? 'dueDate' : q.dateField === 'paid' ? 'paidAt' : 'competenceDate';
    const [rows, total, groups] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        include: ENTRY_INCLUDE,
        orderBy: [{ [field]: 'desc' }, { createdAt: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.ledgerEntry.count({ where }),
      this.prisma.ledgerEntry.groupBy({
        by: ['kind', 'status'],
        where: { ...where, status: q.status ?? { not: LedgerEntryStatus.CANCELED }, kind: q.kind ?? { not: LedgerEntryKind.TRANSFER } },
        _sum: { amountCents: true, paidAmountCents: true },
      }),
    ]);
    let received = 0;
    let paid = 0;
    let openIncome = 0;
    let openExpense = 0;
    for (const g of groups) {
      if (g.status === 'CANCELED') continue;
      const open = g._sum.amountCents ?? 0;
      const done = g._sum.paidAmountCents ?? 0;
      if (g.kind === 'INCOME') {
        if (g.status === 'PAID') received += done;
        else openIncome += open;
      } else if (g.kind === 'EXPENSE') {
        if (g.status === 'PAID') paid += done;
        else openExpense += open;
      }
    }
    const result: Paged<EntryView> & { summary: Record<string, number> } = {
      ...toPaged(rows.map((r) => this.view(r)), total, q),
      summary: {
        receivedCents: received,
        paidCents: paid,
        balanceCents: received - paid,
        openIncomeCents: openIncome,
        openExpenseCents: openExpense,
      },
    };
    return result;
  }

  /** Para a agenda do Financeiro 4: lançamentos já no formato da lista, com filtro e ordem próprios (sem paginar). */
  async listViews(
    where: Prisma.LedgerEntryWhereInput,
    orderBy: Prisma.LedgerEntryOrderByWithRelationInput[],
    take: number,
  ): Promise<EntryView[]> {
    const rows = await this.prisma.ledgerEntry.findMany({ where, include: ENTRY_INCLUDE, orderBy, take });
    return rows.map((r) => this.view(r));
  }

  private async rowOrThrow(tenantId: string, id: string, db: Db | PrismaService = this.prisma): Promise<EntryRow> {
    const row = await db.ledgerEntry.findFirst({ where: { id, tenantId }, include: ENTRY_INCLUDE });
    if (!row) throw new NotFoundException('Lançamento não encontrado.');
    return row;
  }

  async get(tenantId: string, id: string): Promise<EntryView> {
    return this.view(await this.rowOrThrow(tenantId, id));
  }

  /** Detalhe com rateio, anexos (URLs assinadas) e histórico de auditoria. */
  async detail(tenantId: string, id: string) {
    const row = await this.rowOrThrow(tenantId, id);
    const [attachments, history] = await Promise.all([
      this.attachments.list(tenantId, id),
      this.audit.list({ tenantId, module: 'ledger', entityType: 'LedgerEntry', entityId: id, limit: 50 }),
    ]);
    return { ...this.view(row), attachments, history: history.items };
  }

  /* ───────────── Validação ───────────── */

  private async actorName(actorId: string | null): Promise<string | null> {
    if (!actorId) return null;
    const u = await this.prisma.adminUser.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    return u?.name?.trim() || u?.email || null;
  }

  private async validateRefs(
    db: Db,
    tenantId: string,
    e: { kind: LedgerEntryKind; accountId: string; categoryId: string | null; contactId: string | null; branchId: string | null; memberId?: string | null; splits: { costCenterId: string; amountCents: number }[]; amountCents: number },
    opts: { checkAccountActive: boolean },
  ) {
    const acc = await db.ledgerAccount.findFirst({ where: { id: e.accountId, tenantId }, select: { archivedAt: true, active: true } });
    if (!acc) throw new BadRequestException('Conta não encontrada.');
    if (opts.checkAccountActive && (acc.archivedAt || !acc.active)) throw new BadRequestException('Conta arquivada ou inativa.');
    if (e.categoryId) {
      const cat = await db.ledgerCategory.findFirst({ where: { id: e.categoryId, tenantId }, select: { kind: true, archivedAt: true } });
      if (!cat) throw new BadRequestException('Categoria não encontrada.');
      if (cat.kind !== e.kind) throw new BadRequestException('A categoria não combina com o tipo do lançamento.');
    }
    if (e.contactId) {
      const c = await db.ledgerContact.findFirst({ where: { id: e.contactId, tenantId }, select: { id: true } });
      if (!c) throw new BadRequestException('Fornecedor ou favorecido não encontrado.');
    }
    if (e.branchId) {
      const b = await db.churchBranch.findFirst({ where: { id: e.branchId, tenantId }, select: { id: true } });
      if (!b) throw new BadRequestException('Filial não encontrada.');
    }
    if (e.memberId) {
      const m = await db.member.findFirst({ where: { id: e.memberId, tenantId }, select: { id: true } });
      if (!m) throw new BadRequestException('Membro não encontrado.');
    }
    if (e.splits.length) {
      const ids = e.splits.map((s) => s.costCenterId);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('Centro de custo repetido no rateio.');
      const found = await db.ledgerCostCenter.count({ where: { tenantId, id: { in: ids } } });
      if (found !== ids.length) throw new BadRequestException('Centro de custo não encontrado.');
      const sum = e.splits.reduce((s, x) => s + x.amountCents, 0);
      if (sum !== e.amountCents) throw new BadRequestException('A soma do rateio deve ser igual ao valor do lançamento.');
    }
  }

  private needsApproval(kind: LedgerEntryKind, amountCents: number, cfg: LedgerSettingsView): boolean {
    return kind === 'EXPENSE' && cfg.approvalThresholdCents != null && amountCents >= cfg.approvalThresholdCents;
  }

  /* ───────────── Criação ───────────── */

  private fromDto(dto: CreateEntryDto): BuiltEntry {
    if (dto.kind === 'TRANSFER') throw new BadRequestException('Use a rota de transferências.');
    return {
      kind: dto.kind,
      description: dto.description,
      amountCents: dto.amountCents,
      competenceDate: parseDay(dto.competenceDate),
      dueDate: dto.dueDate ? parseDay(dto.dueDate) : null,
      accountId: dto.accountId,
      categoryId: dto.categoryId,
      paymentMethod: dto.paymentMethod ?? null,
      contactId: dto.contactId ?? null,
      memberId: dto.memberId ?? null,
      branchId: dto.branchId ?? null,
      documentNumber: dto.documentNumber ?? null,
      notes: dto.notes ?? null,
      splits: (dto.splits ?? []).map((s) => ({ costCenterId: s.costCenterId, amountCents: s.amountCents })),
    };
  }

  private async insert(
    tx: Db,
    tenantId: string,
    actor: { id: string | null; name: string | null },
    b: BuiltEntry,
    extra: {
      source?: LedgerEntrySource;
      sourceRef?: string | null;
      recurrenceId?: string | null;
      installment?: { groupId: string; number: number; total: number };
      cashCountId?: string | null;
      approval: LedgerApprovalStatus;
      paid?: { paidAt: Date; paymentMethod?: LedgerPaymentMethod; interestCents?: number; fineCents?: number; discountCents?: number };
    },
  ) {
    const interest = extra.paid?.interestCents ?? 0;
    const fine = extra.paid?.fineCents ?? 0;
    const discount = extra.paid?.discountCents ?? 0;
    const paidAmount = extra.paid ? b.amountCents + interest + fine - discount : null;
    if (paidAmount !== null && paidAmount <= 0) throw new BadRequestException('O valor pago deve ser maior que zero.');
    return tx.ledgerEntry.create({
      data: {
        tenantId,
        branchId: b.branchId,
        kind: b.kind,
        status: extra.paid ? LedgerEntryStatus.PAID : LedgerEntryStatus.OPEN,
        description: b.description,
        amountCents: b.amountCents,
        interestCents: interest,
        fineCents: fine,
        discountCents: discount,
        paidAmountCents: paidAmount,
        competenceDate: b.competenceDate,
        dueDate: b.dueDate,
        paidAt: extra.paid?.paidAt ?? null,
        accountId: b.accountId,
        categoryId: b.categoryId,
        paymentMethod: extra.paid?.paymentMethod ?? b.paymentMethod,
        contactId: b.contactId,
        memberId: b.memberId,
        documentNumber: b.documentNumber,
        notes: b.notes,
        source: extra.source ?? LedgerEntrySource.MANUAL,
        sourceRef: extra.sourceRef ?? null,
        recurrenceId: extra.recurrenceId ?? null,
        installmentGroupId: extra.installment?.groupId ?? null,
        installmentNumber: extra.installment?.number ?? null,
        installmentTotal: extra.installment?.total ?? null,
        approvalStatus: extra.approval,
        cashCountId: extra.cashCountId ?? null,
        createdById: actor.id,
        createdByName: actor.name,
        splits: b.splits.length ? { create: b.splits.map((s) => ({ tenantId, costCenterId: s.costCenterId, amountCents: s.amountCents })) } : undefined,
      },
      select: { id: true },
    });
  }

  /** Cria receita ou despesa (simples, parcelada, recorrente ou já paga). */
  async create(tenantId: string, actorId: string, dto: CreateEntryDto): Promise<{ entry: EntryView; count: number }> {
    const b = this.fromDto(dto);
    if (dto.installments && dto.recurrence) throw new BadRequestException('Escolha parcelar ou repetir, não os dois.');
    if (dto.paid && (dto.installments || dto.recurrence)) {
      throw new BadRequestException('Lançamento parcelado ou recorrente nasce em aberto.');
    }
    if (dto.recurrence?.endDate && parseDay(dto.recurrence.endDate) < (b.dueDate ?? b.competenceDate)) {
      throw new BadRequestException('A data final da recorrência é anterior ao início.');
    }
    const cfg = await this.settings.get(tenantId);
    const actor = { id: actorId, name: await this.actorName(actorId) };
    const paid = dto.paid ? { ...dto.paid, paidAt: parseDay(dto.paid.paidAt) } : undefined;

    const result = await this.prisma.$transaction(async (tx) => {
      await this.validateRefs(tx, tenantId, { ...b, categoryId: b.categoryId }, { checkAccountActive: true });
      if (paid) await this.period.assertOpen(tenantId, [b.accountId], paid.paidAt, tx);
      // Despesa que já nasce paga é registro de algo que aconteceu: a aprovação não se aplica.
      const approval = !paid && this.needsApproval(b.kind, b.amountCents, cfg) ? LedgerApprovalStatus.PENDING : LedgerApprovalStatus.NOT_REQUIRED;

      let firstId: string;
      let count = 1;
      if (dto.installments) {
        const { count: n, intervalMonths } = dto.installments;
        const groupId = randomUUID();
        const parts = splitEvenly(b.amountCents, n);
        if (parts[0] < 1) throw new BadRequestException('Valor pequeno demais para tantas parcelas.');
        const baseDue = b.dueDate ?? b.competenceDate;
        const ids: string[] = [];
        for (let i = 0; i < n; i += 1) {
          const amount = parts[i];
          const splits = b.splits.length ? this.scaleSplits(b.splits, b.amountCents, amount) : [];
          const row = await this.insert(
            tx,
            tenantId,
            actor,
            {
              ...b,
              amountCents: amount,
              splits,
              description: `${b.description} (${i + 1}/${n})`,
              competenceDate: addMonths(b.competenceDate, intervalMonths * i),
              dueDate: addMonths(baseDue, intervalMonths * i),
            },
            { installment: { groupId, number: i + 1, total: n }, approval: this.needsApproval(b.kind, amount, cfg) ? LedgerApprovalStatus.PENDING : LedgerApprovalStatus.NOT_REQUIRED },
          );
          ids.push(row.id);
        }
        firstId = ids[0];
        count = n;
      } else if (dto.recurrence) {
        const start = b.dueDate ?? b.competenceDate;
        const template: RecurrenceTemplate = {
          description: b.description,
          accountId: b.accountId,
          categoryId: b.categoryId,
          paymentMethod: b.paymentMethod,
          contactId: b.contactId,
          memberId: b.memberId,
          branchId: b.branchId,
          documentNumber: b.documentNumber,
          notes: b.notes,
          splits: b.splits,
          competenceStart: fmtDay(b.competenceDate) as string,
          dueStart: fmtDay(b.dueDate),
        };
        const rec = await tx.ledgerRecurrence.create({
          data: {
            tenantId,
            kind: b.kind,
            description: b.description,
            amountCents: b.amountCents,
            frequency: dto.recurrence.frequency,
            startDate: start,
            endDate: dto.recurrence.endDate ? parseDay(dto.recurrence.endDate) : null,
            template: template as unknown as Prisma.InputJsonValue,
            createdById: actorId,
          },
        });
        count = await this.generateRecurrence(tx, tenantId, rec, template, actor, cfg, this.horizon(12));
        const first = await tx.ledgerEntry.findFirst({ where: { tenantId, recurrenceId: rec.id }, orderBy: { competenceDate: 'asc' }, select: { id: true } });
        if (!first) throw new BadRequestException('A recorrência não gerou lançamentos.');
        firstId = first.id;
      } else {
        firstId = (await this.insert(tx, tenantId, actor, b, { approval, paid })).id;
      }
      await this.audit.record(
        {
          tenantId,
          actor: { id: actorId },
          module: 'ledger',
          entityType: 'LedgerEntry',
          entityId: firstId,
          action: 'CREATE',
          after: { ...dto, count },
        },
        tx,
      );
      return { firstId, count };
    });
    return { entry: await this.get(tenantId, result.firstId), count: result.count };
  }

  private scaleSplits(splits: { costCenterId: string; amountCents: number }[], total: number, target: number) {
    const out = splits.map((s) => ({ ...s, amountCents: Math.floor((s.amountCents * target) / total) }));
    out[out.length - 1].amountCents += target - out.reduce((a, s) => a + s.amountCents, 0);
    return out;
  }

  /**
   * Cria um lançamento automático (contagem de culto, dízimo, Asaas, evento, célula, importação).
   * Idempotente por `(source, sourceRef)`: se já existir, devolve o existente com `created: false`.
   */
  async createSystemEntry(
    tenantId: string,
    input: SystemEntryInput,
    actor?: { id?: string | null; name?: string | null } | null,
    replaces?: { id: string; reason: string },
  ) {
    const existing = replaces ? null : await this.prisma.ledgerEntry.findFirst({ where: { tenantId, source: input.source, sourceRef: input.sourceRef }, select: { id: true } });
    if (existing) return { id: existing.id, created: false };
    const b: BuiltEntry = {
      kind: input.kind,
      description: input.description,
      amountCents: input.amountCents,
      competenceDate: parseDay(input.competenceDate),
      dueDate: input.dueDate ? parseDay(input.dueDate) : null,
      accountId: input.accountId,
      categoryId: input.categoryId,
      paymentMethod: input.paymentMethod ?? null,
      contactId: input.contactId ?? null,
      memberId: input.memberId ?? null,
      branchId: input.branchId ?? null,
      documentNumber: input.documentNumber ?? null,
      notes: input.notes ?? null,
      splits: input.splits ?? [],
    };
    const paid = input.paid ? { ...input.paid, paidAt: parseDay(input.paid.paidAt) } : undefined;
    const run = () => this.prisma.$transaction(async (tx) => {
      if (replaces) {
        await this.cancelRow(tx, tenantId, actor?.id ?? null, replaces.id, replaces.reason);
        await this.releaseCanceledRef(tenantId, input.source, input.sourceRef, tx);
      }
      await this.validateRefs(tx, tenantId, { ...b, memberId: null }, { checkAccountActive: false });
      if (paid) await this.period.assertOpen(tenantId, [b.accountId], paid.paidAt, tx);
      const created = await this.insert(
        tx,
        tenantId,
        { id: actor?.id ?? null, name: actor?.name ?? (await this.actorName(actor?.id ?? null)) },
        b,
        { source: input.source, sourceRef: input.sourceRef, cashCountId: input.cashCountId, approval: LedgerApprovalStatus.NOT_REQUIRED, paid },
      );
      await this.audit.record(
        { tenantId, actor: actor ?? null, module: 'ledger', entityType: 'LedgerEntry', entityId: created.id, action: 'CREATE', meta: { source: input.source, sourceRef: input.sourceRef }, after: input },
        tx,
      );
      return created;
    });
    try {
      return { id: (await run()).id, created: true };
    } catch (err) {
      // Duas chamadas ao mesmo tempo com a mesma origem: quem perde a corrida devolve o que a outra criou.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await this.prisma.ledgerEntry.findFirst({ where: { tenantId, source: input.source, sourceRef: input.sourceRef }, select: { id: true } });
        if (winner) return { id: winner.id, created: false };
      }
      throw err;
    }
  }

  /**
   * Libera a referência de um lançamento automático cancelado, para a mesma origem poder lançar de novo.
   * O cancelado continua no histórico, com a referência antiga marcada.
   */
  async releaseCanceledRef(tenantId: string, source: LedgerEntrySource, sourceRef: string, db: Db = this.prisma): Promise<void> {
    await db.ledgerEntry.updateMany({
      where: { tenantId, source, sourceRef, status: LedgerEntryStatus.CANCELED },
      data: { sourceRef: `${sourceRef.slice(0, 110)}~${Date.now()}` },
    });
  }

  /** Trava a linha até o fim da transação: pagar, desfazer, cancelar e conciliar não correm ao mesmo tempo. */
  async lockRow(tx: Db, tenantId: string, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM ledger_entries WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  }

  /* ───────────── Recorrência ───────────── */

  private horizon(months: number): Date {
    return addMonths(todayDay(), months);
  }

  private async generateRecurrence(
    tx: Db,
    tenantId: string,
    rec: { id: string; kind: LedgerEntryKind; amountCents: number; frequency: LedgerRecurrenceFrequency; endDate: Date | null },
    template: RecurrenceTemplate,
    actor: { id: string | null; name: string | null },
    cfg: LedgerSettingsView,
    until: Date,
  ): Promise<number> {
    const limit = rec.endDate && rec.endDate < until ? rec.endDate : until;
    const compStart = parseDay(template.competenceStart);
    const dueStart = template.dueStart ? parseDay(template.dueStart) : null;
    const start = dueStart ?? compStart;
    const existing = new Set(
      (await tx.ledgerEntry.findMany({ where: { tenantId, recurrenceId: rec.id }, select: { sourceRef: true } })).map((r) => r.sourceRef),
    );
    let created = 0;
    for (let i = 0; i < 600; i += 1) {
      const date = stepDate(start, rec.frequency, i);
      if (date > limit) break;
      const ref = `${rec.id}:${fmtDay(date)}`;
      if (existing.has(ref)) continue;
      await this.insert(
        tx,
        tenantId,
        actor,
        {
          kind: rec.kind,
          description: template.description,
          amountCents: rec.amountCents,
          competenceDate: stepDate(compStart, rec.frequency, i),
          dueDate: dueStart ? date : null,
          accountId: template.accountId,
          categoryId: template.categoryId,
          paymentMethod: template.paymentMethod,
          contactId: template.contactId,
          memberId: template.memberId,
          branchId: template.branchId,
          documentNumber: template.documentNumber,
          notes: template.notes,
          splits: template.splits,
        },
        {
          source: LedgerEntrySource.RECURRENCE,
          sourceRef: ref,
          recurrenceId: rec.id,
          approval: this.needsApproval(rec.kind, rec.amountCents, cfg) ? LedgerApprovalStatus.PENDING : LedgerApprovalStatus.NOT_REQUIRED,
        },
      );
      created += 1;
    }
    await tx.ledgerRecurrence.update({ where: { id: rec.id }, data: { generatedUntil: limit } });
    return created;
  }

  /** Sem job em segundo plano: ao listar, completa os 12 meses quando faltam menos de 3. */
  async extendRecurrences(tenantId: string): Promise<void> {
    const threshold = this.horizon(3);
    const due = (
      await this.prisma.ledgerRecurrence.findMany({
        where: { tenantId, active: true, OR: [{ generatedUntil: null }, { generatedUntil: { lt: threshold } }] },
      })
    ).filter((r) => !(r.endDate && r.generatedUntil && r.generatedUntil >= r.endDate));
    if (!due.length) return;
    const cfg = await this.settings.get(tenantId);
    for (const rec of due) {
      const actor = { id: rec.createdById, name: await this.actorName(rec.createdById) };
      await this.prisma.$transaction((tx) =>
        this.generateRecurrence(tx, tenantId, rec, rec.template as unknown as RecurrenceTemplate, actor, cfg, this.horizon(12)),
      );
    }
  }

  async listRecurrences(tenantId: string) {
    const rows = await this.prisma.ledgerRecurrence.findMany({
      where: { tenantId },
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
      include: { _count: { select: { entries: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      description: r.description,
      amountCents: r.amountCents,
      frequency: r.frequency,
      startDate: fmtDay(r.startDate) as string,
      endDate: fmtDay(r.endDate),
      generatedUntil: fmtDay(r.generatedUntil),
      active: r.active,
      entryCount: r._count.entries,
    }));
  }

  async updateRecurrence(tenantId: string, actorId: string, id: string, dto: UpdateRecurrenceDto) {
    const rec = await this.prisma.ledgerRecurrence.findFirst({ where: { id, tenantId } });
    if (!rec) throw new NotFoundException('Recorrência não encontrada.');
    const endDate = dto.endDate === undefined ? rec.endDate : dto.endDate ? parseDay(dto.endDate) : null;
    if (endDate && endDate < rec.startDate) throw new BadRequestException('A data final é anterior ao início.');
    const cfg = await this.settings.get(tenantId);
    const actor = { id: rec.createdById, name: await this.actorName(rec.createdById) };
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerRecurrence.update({ where: { id }, data: { endDate } });
      if (endDate) {
        // A data da ocorrência está na referência (`<id>:AAAA-MM-DD`): vale mesmo que o vencimento tenha sido editado.
        await tx.ledgerEntry.deleteMany({
          where: { tenantId, recurrenceId: id, status: LedgerEntryStatus.OPEN, sourceRef: { gt: `${id}:${fmtDay(endDate)}` } },
        });
      }
      if (rec.active) {
        // Estender depois de encurtar: completa o que falta (o que já existe, até cancelado, não se repete).
        await this.generateRecurrence(tx, tenantId, { ...rec, endDate }, rec.template as unknown as RecurrenceTemplate, actor, cfg, this.horizon(12));
      }
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerRecurrence', entityId: id, action: 'UPDATE', before: { endDate: rec.endDate }, after: { endDate } },
        tx,
      );
    });
    return (await this.listRecurrences(tenantId)).find((r) => r.id === id);
  }

  /** Desativa e apaga os lançamentos futuros ainda em aberto. */
  async deactivateRecurrence(tenantId: string, actorId: string, id: string) {
    const rec = await this.prisma.ledgerRecurrence.findFirst({ where: { id, tenantId } });
    if (!rec) throw new NotFoundException('Recorrência não encontrada.');
    const removed = await this.prisma.$transaction(async (tx) => {
      const del = await tx.ledgerEntry.deleteMany({
        where: { tenantId, recurrenceId: id, status: LedgerEntryStatus.OPEN, competenceDate: { gt: todayDay() }, reconciledAt: null },
      });
      await tx.ledgerRecurrence.update({ where: { id }, data: { active: false } });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerRecurrence', entityId: id, action: 'UPDATE', meta: { deactivated: true, removedEntries: del.count } },
        tx,
      );
      return del.count;
    });
    return { removed };
  }

  /* ───────────── Edição ───────────── */

  async update(tenantId: string, actorId: string, id: string, dto: UpdateEntryDto): Promise<EntryView> {
    const before = await this.rowOrThrow(tenantId, id);
    if (before.status === 'CANCELED') throw new ConflictException('Lançamento cancelado não pode ser editado.');
    const cfg = await this.settings.get(tenantId);

    if (before.kind === 'TRANSFER') {
      const touched = Object.keys(dto).filter((k) => !['description', 'notes'].includes(k) && (dto as Record<string, unknown>)[k] !== undefined);
      if (touched.length) throw new BadRequestException('Transferências só permitem editar descrição e observações.');
    }
    if (before.source !== 'MANUAL' && before.source !== 'RECURRENCE') {
      for (const f of AUTOMATIC_LOCKED_FIELDS) {
        const v = dto[f];
        if (v !== undefined && v !== before[f]) {
          throw new BadRequestException('Lançamento automático: só categoria, rateio e observações podem ser alterados.');
        }
      }
    }
    if (before.status === 'PAID' && before.kind !== 'TRANSFER') {
      if ((dto.amountCents !== undefined && dto.amountCents !== before.amountCents) || (dto.accountId !== undefined && dto.accountId !== before.accountId)) {
        throw new ConflictException('Desfaça o pagamento para alterar o valor ou a conta.');
      }
    }
    if (before.reconciledAt && (dto.amountCents !== undefined || dto.accountId !== undefined)) {
      throw new ConflictException('Lançamento conciliado: desfaça a conciliação antes.');
    }

    const amountCents = dto.amountCents ?? before.amountCents;
    const accountId = dto.accountId ?? before.accountId;
    const categoryId = dto.categoryId !== undefined ? dto.categoryId : before.categoryId;
    const splits =
      dto.splits !== undefined
        ? dto.splits.map((s) => ({ costCenterId: s.costCenterId, amountCents: s.amountCents }))
        : before.splits.map((s) => ({ costCenterId: s.costCenterId, amountCents: s.amountCents }));
    if (dto.splits === undefined && splits.length && dto.amountCents !== undefined && dto.amountCents !== before.amountCents) {
      throw new BadRequestException('Ajuste o rateio para somar o novo valor.');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.lockRow(tx, tenantId, id);
      const now = await this.rowOrThrow(tenantId, id, tx);
      if (now.status !== before.status || !!now.reconciledAt !== !!before.reconciledAt || now.approvalStatus !== before.approvalStatus) {
        throw new ConflictException('O lançamento mudou de situação. Atualize a tela.');
      }
      if (before.kind !== 'TRANSFER') {
        await this.validateRefs(
          tx,
          tenantId,
          { kind: before.kind, accountId, categoryId, contactId: dto.contactId !== undefined ? dto.contactId : before.contactId, branchId: dto.branchId !== undefined ? dto.branchId : before.branchId, memberId: dto.memberId, splits, amountCents },
          { checkAccountActive: accountId !== before.accountId },
        );
      }
      if (before.status === 'PAID') await this.period.assertOpen(tenantId, [before.accountId, before.transferAccountId], before.paidAt, tx);
      let approval = before.approvalStatus;
      if (before.kind === 'EXPENSE' && before.status === 'OPEN' && dto.amountCents !== undefined) {
        if (approval === 'NOT_REQUIRED' && this.needsApproval('EXPENSE', amountCents, cfg)) approval = LedgerApprovalStatus.PENDING;
        else if (approval === 'APPROVED' && amountCents !== before.amountCents && this.needsApproval('EXPENSE', amountCents, cfg)) approval = LedgerApprovalStatus.PENDING;
        else if (approval === 'PENDING' && !this.needsApproval('EXPENSE', amountCents, cfg)) approval = LedgerApprovalStatus.NOT_REQUIRED;
      }
      if (dto.splits !== undefined) await tx.ledgerEntrySplit.deleteMany({ where: { entryId: id } });
      await tx.ledgerEntry.update({
        where: { id },
        data: {
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.amountCents !== undefined ? { amountCents: dto.amountCents } : {}),
          ...(dto.competenceDate !== undefined ? { competenceDate: parseDay(dto.competenceDate) } : {}),
          ...(dto.dueDate !== undefined ? { dueDate: dto.dueDate ? parseDay(dto.dueDate) : null } : {}),
          ...(dto.accountId !== undefined ? { accountId: dto.accountId } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.paymentMethod !== undefined ? { paymentMethod: dto.paymentMethod } : {}),
          ...(dto.contactId !== undefined ? { contactId: dto.contactId } : {}),
          ...(dto.memberId !== undefined ? { memberId: dto.memberId } : {}),
          ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
          ...(dto.documentNumber !== undefined ? { documentNumber: dto.documentNumber } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          approvalStatus: approval,
          ...(dto.splits !== undefined && splits.length
            ? { splits: { create: splits.map((s) => ({ tenantId, costCenterId: s.costCenterId, amountCents: s.amountCents })) } }
            : {}),
        },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerEntry', entityId: id, action: 'UPDATE', before: this.view(before), after: dto },
        tx,
      );
    });
    return this.get(tenantId, id);
  }

  /* ───────────── Ciclo: pagar, desfazer, cancelar ───────────── */

  private async payInTx(
    tx: Db,
    tenantId: string,
    actorId: string,
    id: string,
    p: { paidAt: string; accountId?: string; paymentMethod?: LedgerPaymentMethod; interestCents?: number; fineCents?: number; discountCents?: number },
  ) {
    await this.lockRow(tx, tenantId, id);
    const e = await this.rowOrThrow(tenantId, id, tx);
    if (e.kind === 'TRANSFER') throw new BadRequestException('Transferência já nasce paga.');
    if (e.status === 'PAID') throw new ConflictException('Lançamento já está pago.');
    if (e.status === 'CANCELED') throw new ConflictException('Lançamento cancelado.');
    if (e.approvalStatus === 'PENDING' || e.approvalStatus === 'REJECTED') {
      throw new ConflictException(e.approvalStatus === 'PENDING' ? 'Despesa aguardando aprovação.' : 'Despesa rejeitada.');
    }
    const paidAt = parseDay(p.paidAt);
    const accountId = p.accountId ?? e.accountId;
    if (p.accountId && p.accountId !== e.accountId) {
      const acc = await tx.ledgerAccount.findFirst({ where: { id: p.accountId, tenantId }, select: { archivedAt: true, active: true } });
      if (!acc) throw new BadRequestException('Conta não encontrada.');
      if (acc.archivedAt || !acc.active) throw new BadRequestException('Conta arquivada ou inativa.');
    }
    await this.period.assertOpen(tenantId, [accountId], paidAt, tx);
    const interest = p.interestCents ?? 0;
    const fine = p.fineCents ?? 0;
    const discount = p.discountCents ?? 0;
    const paidAmount = e.amountCents + interest + fine - discount;
    if (paidAmount <= 0) throw new BadRequestException('O valor pago deve ser maior que zero.');
    await tx.ledgerEntry.update({
      where: { id },
      data: {
        status: LedgerEntryStatus.PAID,
        paidAt,
        accountId,
        paymentMethod: p.paymentMethod ?? e.paymentMethod,
        interestCents: interest,
        fineCents: fine,
        discountCents: discount,
        paidAmountCents: paidAmount,
      },
    });
    await this.audit.record(
      { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerEntry', entityId: id, action: 'PAY', before: { status: e.status }, after: { status: 'PAID', paidAt: p.paidAt, accountId, paidAmountCents: paidAmount } },
      tx,
    );
  }

  async pay(tenantId: string, actorId: string, id: string, dto: PayEntryDto): Promise<EntryView> {
    await this.prisma.$transaction((tx) => this.payInTx(tx, tenantId, actorId, id, dto));
    return this.get(tenantId, id);
  }

  async bulkPay(tenantId: string, actorId: string, dto: BulkPayDto) {
    const failed: { id: string; message: string }[] = [];
    let paid = 0;
    for (const id of new Set(dto.ids)) {
      try {
        await this.prisma.$transaction((tx) =>
          this.payInTx(tx, tenantId, actorId, id, { paidAt: dto.paidAt, accountId: dto.accountId, paymentMethod: dto.paymentMethod }),
        );
        paid += 1;
      } catch (err) {
        failed.push({ id, message: err instanceof HttpException ? err.message : 'Erro ao pagar.' });
      }
    }
    return { paid, failed };
  }

  async unpay(tenantId: string, actorId: string, id: string): Promise<EntryView> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockRow(tx, tenantId, id);
      const e = await this.rowOrThrow(tenantId, id, tx);
      if (e.kind === 'TRANSFER') throw new BadRequestException('Cancele a transferência em vez de desfazer o pagamento.');
      if (e.status !== 'PAID') throw new ConflictException('Lançamento não está pago.');
      if (e.reconciledAt) throw new ConflictException('Lançamento conciliado: desfaça a conciliação antes.');
      await this.period.assertOpen(tenantId, [e.accountId], e.paidAt, tx);
      await tx.ledgerEntry.update({
        where: { id },
        data: { status: LedgerEntryStatus.OPEN, paidAt: null, paidAmountCents: null, interestCents: 0, fineCents: 0, discountCents: 0 },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerEntry', entityId: id, action: 'UNPAY', before: { status: 'PAID', paidAt: fmtDay(e.paidAt), paidAmountCents: e.paidAmountCents }, after: { status: 'OPEN' } },
        tx,
      );
    });
    return this.get(tenantId, id);
  }

  async cancel(tenantId: string, actorId: string, id: string, dto: CancelEntryDto): Promise<EntryView> {
    await this.prisma.$transaction((tx) => this.cancelRow(tx, tenantId, actorId, id, dto.reason));
    return this.get(tenantId, id);
  }

  private async cancelRow(tx: Prisma.TransactionClient, tenantId: string, actorId: string | null, id: string, reason: string): Promise<void> {
    await this.lockRow(tx, tenantId, id);
    const e = await this.rowOrThrow(tenantId, id, tx);
    if (e.status === 'CANCELED') throw new ConflictException('Lançamento já está cancelado.');
    if (e.reconciledAt) throw new ConflictException('Lançamento conciliado: desfaça a conciliação antes.');
    if (e.status === 'PAID') await this.period.assertOpen(tenantId, [e.accountId, e.transferAccountId], e.paidAt, tx);
    await tx.ledgerEntry.update({
      where: { id },
      data: { status: LedgerEntryStatus.CANCELED, canceledAt: new Date(), cancelReason: reason },
    });
    await this.audit.record(
      { tenantId, actor: actorId ? { id: actorId } : null, module: 'ledger', entityType: 'LedgerEntry', entityId: id, action: 'CANCEL', before: { status: e.status }, after: { status: 'CANCELED' }, meta: { reason } },
      tx,
    );
  }

  /* ───────────── Transferência ───────────── */

  async transfer(tenantId: string, actorId: string, dto: CreateTransferDto): Promise<EntryView> {
    if (dto.fromAccountId === dto.toAccountId) throw new BadRequestException('Escolha contas diferentes na transferência.');
    const date = parseDay(dto.date);
    const actor = { id: actorId, name: await this.actorName(actorId) };
    const id = await this.prisma.$transaction(async (tx) => {
      const accounts = await tx.ledgerAccount.findMany({ where: { tenantId, id: { in: [dto.fromAccountId, dto.toAccountId] } }, select: { id: true, archivedAt: true, active: true } });
      if (accounts.length !== 2) throw new BadRequestException('Conta não encontrada.');
      if (accounts.some((a) => a.archivedAt || !a.active)) throw new BadRequestException('Conta arquivada ou inativa.');
      await this.period.assertOpen(tenantId, [dto.fromAccountId, dto.toAccountId], date, tx);
      const created = await tx.ledgerEntry.create({
        data: {
          tenantId,
          kind: LedgerEntryKind.TRANSFER,
          status: LedgerEntryStatus.PAID,
          description: dto.description || 'Transferência entre contas',
          amountCents: dto.amountCents,
          paidAmountCents: dto.amountCents,
          competenceDate: date,
          paidAt: date,
          accountId: dto.fromAccountId,
          transferAccountId: dto.toAccountId,
          notes: dto.notes ?? null,
          createdById: actor.id,
          createdByName: actor.name,
        },
        select: { id: true },
      });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerEntry', entityId: created.id, action: 'CREATE', after: { transfer: dto } },
        tx,
      );
      return created.id;
    });
    return this.get(tenantId, id);
  }
}
