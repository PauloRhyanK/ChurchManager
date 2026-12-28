import { ConflictException, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { fmtDay, parseDay, todayDay } from '../core/ledger-dates';
import { LedgerCategoriesService } from '../core/ledger-categories.service';
import { LedgerEntriesService } from '../core/ledger-entries.service';
import { LedgerPeriodService } from '../core/ledger-period.service';
import { LedgerSettingsService } from '../core/ledger-settings.service';

type Source = 'ASAAS' | 'EVENT';
type TxRow = Prisma.FinancialTransactionGetPayload<object>;
type PayMethod = 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'OTHER';

/** Status de `financial_transactions` em que o dinheiro está (ou voltou a estar) com a igreja. */
const ACTIVE_STATUS = new Set(['CONFIRMED']);
/** Estorno em andamento não muda nada: ainda pode ser negado. */
const NEUTRAL_STATUS = new Set(['REFUND_IN_PROGRESS']);

/** Contribuição pelas fotos do culto (`PHOTO_TX_TYPE` da mídia); literal aqui para o livro-caixa não importar a mídia. */
const MEDIA_PHOTOS_TX_TYPE = 'MEDIA_PHOTO_PACKAGE';

export const BRIDGE_ENTITY = 'AsaasBridge';
const CANCEL_PREFIX = 'Asaas:';

export type BridgeOutcome =
  | 'created'
  | 'unchanged'
  | 'canceled'
  | 'reversed'
  | 'restored'
  | 'skipped'
  | 'error';

export interface BridgeResult {
  paymentId: string;
  outcome: BridgeOutcome;
  detail?: string;
}

interface PaymentPayload {
  value: number | null;
  netValue: number | null;
  paidOn: string | null;
  billingType: string | null;
  description: string | null;
}

const ymd = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cents = (reais: number) => Math.round(reais * 100);
const BRL = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (d: string) => d.split('-').reverse().join('/');

function payMethod(billing: string | null | undefined): PayMethod {
  switch (billing) {
    case 'PIX':
    case 'BOLETO':
    case 'CREDIT_CARD':
    case 'DEBIT_CARD':
      return billing;
    default:
      return 'OTHER';
  }
}

function isUnique(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

/**
 * Ponte Asaas → livro-caixa. Lê o estado atual das `financial_transactions` de um pagamento e
 * reconcilia os lançamentos (`source ASAAS` ou `EVENT`, `sourceRef` = id do pagamento).
 * Baseada em estado, não em evento: o mesmo método serve ao webhook, ao reenvio e ao backfill,
 * e repetir a chamada nunca duplica nada. Nunca lança: erros viram log, Sentry e auditoria.
 */
@Injectable()
export class AsaasLedgerBridgeService {
  private readonly logger = new Logger(AsaasLedgerBridgeService.name);
  private readonly inFlight = new Map<string, Promise<BridgeResult>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly entries: LedgerEntriesService,
    private readonly period: LedgerPeriodService,
    private readonly settings: LedgerSettingsService,
    private readonly categories: LedgerCategoriesService,
    private readonly audit: AuditService,
  ) {}

  /** Ponto de chamada do webhook: depois do commit, sem nunca rejeitar. */
  syncPayment(tenantId: string, paymentId: string): Promise<BridgeResult> {
    const key = `${tenantId}:${paymentId}`;
    // Em fila, nunca descartada: a execução em andamento pode ter lido o estado antes desta notícia (ex.: estorno logo após a confirmação).
    const previous = this.inFlight.get(key);
    const p: Promise<BridgeResult> = (previous ? previous.then(() => this.run(tenantId, paymentId)) : this.run(tenantId, paymentId)).finally(() => {
      if (this.inFlight.get(key) === p) this.inFlight.delete(key);
    });
    this.inFlight.set(key, p);
    return p;
  }

  private async run(tenantId: string, paymentId: string): Promise<BridgeResult> {
    try {
      try {
        return await this.reconcile(tenantId, paymentId);
      } catch (e) {
        // Duas entregas simultâneas do mesmo pagamento (RECEIVED e CONFIRMED): quem perde a corrida refaz.
        if (isUnique(e)) return await this.reconcile(tenantId, paymentId);
        throw e;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`Ponte Asaas→livro-caixa falhou (tenant ${tenantId}, pagamento ${paymentId}): ${message}`);
      try {
        Sentry.captureException(e, { tags: { module: 'ledger-bridge' }, extra: { tenantId, paymentId } });
      } catch {
        /* observabilidade nunca derruba a ponte */
      }
      await this.record(tenantId, paymentId, 'BRIDGE_ERROR', { message: message.slice(0, 500) });
      return { paymentId, outcome: 'error', detail: message };
    }
  }

  private async record(tenantId: string, entityId: string, action: string, meta: Record<string, unknown>) {
    try {
      await this.audit.record({ tenantId, actor: null, module: 'ledger', entityType: BRIDGE_ENTITY, entityId, action, meta });
    } catch (e) {
      this.logger.warn(`Auditoria da ponte falhou: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async reconcile(tenantId: string, paymentId: string): Promise<BridgeResult> {
    const rows = await this.prisma.financialTransaction.findMany({
      where: { tenantId, asaasPaymentId: paymentId },
      orderBy: { createdAt: 'asc' },
    });
    if (rows.length === 0) return { paymentId, outcome: 'skipped', detail: 'sem transação local' };

    const cfg = await this.settings.get(tenantId);
    const gateway = cfg.gatewayAccountId
      ? await this.prisma.ledgerAccount.findFirst({
          where: { id: cfg.gatewayAccountId, tenantId, kind: 'GATEWAY', archivedAt: null },
          select: { id: true },
        })
      : null;
    if (!gateway) return { paymentId, outcome: 'skipped', detail: 'sem conta de recebimento (Asaas) configurada' };

    const source: Source = rows.some((r) => r.eventOrderId) ? 'EVENT' : 'ASAAS';
    const main = await this.prisma.ledgerEntry.findFirst({ where: { tenantId, source, sourceRef: paymentId } });
    const fee = await this.prisma.ledgerEntry.findFirst({ where: { tenantId, source, sourceRef: `${paymentId}:fee` } });
    const refund = await this.prisma.ledgerEntry.findFirst({ where: { tenantId, source, sourceRef: `${paymentId}:refund` } });

    const statuses = rows.map((r) => r.status);
    if (statuses.some((s) => ACTIVE_STATUS.has(s))) {
      return this.ensureRevenue(tenantId, paymentId, source, gateway.id, rows, main, fee, refund);
    }
    if (statuses.every((s) => NEUTRAL_STATUS.has(s))) return { paymentId, outcome: 'unchanged', detail: 'estorno em andamento' };
    return this.ensureReversed(tenantId, paymentId, source, gateway.id, rows, main, fee, refund);
  }

  /* ───────────── Receita ───────────── */

  private async paymentPayload(tenantId: string, paymentId: string, rows: { rawPayloadRef: unknown; createdAt: Date }[]): Promise<PaymentPayload> {
    const ev = await this.prisma.financialWebhookEvent.findFirst({
      where: { tenantId, paymentId, eventType: { in: ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'] } },
      orderBy: { processedAt: 'desc' },
      select: { payload: true },
    });
    const pay = ((ev?.payload as { payment?: Record<string, unknown> } | null)?.payment ?? {}) as Record<string, unknown>;
    const ref = (rows.find((r) => r.rawPayloadRef && typeof r.rawPayloadRef === 'object')?.rawPayloadRef ?? {}) as Record<string, unknown>;
    return {
      value: num(pay.value),
      netValue: num(pay.netValue),
      paidOn: ymd(pay.clientPaymentDate) ?? ymd(pay.paymentDate) ?? ymd(pay.confirmedDate) ?? ymd(ref.paymentDate),
      billingType: typeof pay.billingType === 'string' ? pay.billingType : null,
      description: typeof pay.description === 'string' ? pay.description : null,
    };
  }

  private async ensureRevenue(
    tenantId: string,
    paymentId: string,
    source: Source,
    accountId: string,
    rows: TxRow[],
    main: { id: string; status: string; cancelReason: string | null; paidAt: Date | null } | null,
    fee: { id: string; status: string; cancelReason: string | null; paidAt: Date | null } | null,
    refund: { id: string; status: string } | null,
  ): Promise<BridgeResult> {
    // Voltou a ser dinheiro recebido: desfaz o que a própria ponte reverteu.
    let restored = false;
    let mainRestored = false;
    if (refund && refund.status !== 'CANCELED') {
      if (await this.tryCancel(tenantId, refund.id, `${CANCEL_PREFIX} cobrança voltou a confirmada`)) restored = true;
    }
    if (main && main.status === 'CANCELED' && main.cancelReason?.startsWith(CANCEL_PREFIX)) {
      mainRestored = await this.restore(tenantId, main.id, main.paidAt);
      restored = mainRestored || restored;
      const feeReverted = fee?.status === 'CANCELED' && !!fee.cancelReason?.startsWith(CANCEL_PREFIX);
      if (mainRestored) {
        if (fee && feeReverted) await this.restore(tenantId, fee.id, fee.paidAt);
      } else {
        // O mês do cancelado fechou: ele fica como está e o dinheiro entra de novo, na data de hoje.
        await this.entries.releaseCanceledRef(tenantId, source, paymentId);
        main = null;
        if (feeReverted) {
          await this.entries.releaseCanceledRef(tenantId, source, `${paymentId}:fee`);
          fee = null;
        }
      }
    }
    const cfg = await this.settings.get(tenantId);
    const payload = await this.paymentPayload(tenantId, paymentId, rows);
    const confirmed = rows.filter((r) => r.status === 'CONFIRMED');
    const sum = confirmed.reduce((a, r) => a + r.amountCents, 0);
    const gross = payload.value && payload.value > 0 ? cents(payload.value) : sum;
    if (gross <= 0) return { paymentId, outcome: 'skipped', detail: 'valor zero' };

    const [chosen, fallback] =
      source === 'EVENT'
        ? [cfg.eventsCategoryId, 'income.events']
        : rows.some((r) => r.type === MEDIA_PHOTOS_TX_TYPE)
          ? [cfg.mediaPhotosCategoryId, 'income.donations']
          : [cfg.cotasCategoryId, 'income.campaigns'];
    const categoryId = main ? '' : (chosen ?? (await this.categories.findBySystemKey(tenantId, fallback!))?.id);
    if (!categoryId && !main) throw new Error('Categoria de receita não encontrada: aplique o modelo do plano de contas ou configure a categoria.');

    const first = confirmed[0] ?? rows[0]!;
    const paidOn = payload.paidOn ?? fmtDay(first.createdAt)!;
    const orderId = rows.find((r) => r.eventOrderId)?.eventOrderId ?? null;

    let memberId: string | null = null;
    let payerName: string | null = null;
    const payerId = rows.find((r) => r.payerProfileId)?.payerProfileId;
    if (payerId) {
      const payer = await this.prisma.financialPayerProfile.findFirst({ where: { id: payerId, tenantId }, select: { name: true, memberId: true } });
      memberId = payer?.memberId ?? null;
      payerName = payer?.name ?? null;
    }

    let eventTitle: string | null = null;
    let splits: { costCenterId: string; amountCents: number }[] = [];
    let splitFee: typeof splits = [];
    const feeCents = payload.netValue !== null && payload.value !== null && payload.netValue < payload.value ? cents(payload.value - payload.netValue) : 0;
    if (orderId) {
      const order = await this.prisma.eventOrder.findFirst({ where: { id: orderId, tenantId }, select: { eventId: true, event: { select: { title: true } } } });
      eventTitle = order?.event.title ?? null;
      const cc = order
        ? await this.prisma.ledgerCostCenter.findFirst({ where: { tenantId, eventId: order.eventId, active: true, archivedAt: null }, select: { id: true } })
        : null;
      if (cc) {
        splits = [{ costCenterId: cc.id, amountCents: gross }];
        if (feeCents > 0) splitFee = [{ costCenterId: cc.id, amountCents: feeCents }];
      }
    }

    const description =
      source === 'EVENT'
        ? `Ingresso${eventTitle ? ` — ${eventTitle}` : ''}${payerName ? ` (${payerName})` : ''}`
        : `${payload.description?.slice(0, 120) ?? 'Cota'}${payerName ? ` — ${payerName}` : ''}`;
    const method = payMethod(payload.billingType ?? first.billingType);

    const create = async (paidAt: string, note: string | null) =>
      this.entries.createSystemEntry(tenantId, {
        kind: 'INCOME',
        source,
        sourceRef: paymentId,
        description: description.slice(0, 255),
        amountCents: gross,
        competenceDate: paidOn,
        accountId,
        categoryId: categoryId!,
        paymentMethod: method,
        memberId,
        documentNumber: paymentId,
        notes: note,
        splits,
        paid: { paidAt, paymentMethod: method },
      });
    let note: string | null = null;
    if (!main) {
      try {
        await create(paidOn, null);
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
        // Mês já fechado: a receita entra hoje, com a data real registrada na observação.
        note = `Recebido em ${brDate(paidOn)}; período fechado, lançado na data de hoje.`;
        await create(fmtDay(todayDay())!, note);
      }
    }

    // Passo próprio e idempotente: se a execução parou entre a receita e a taxa, a próxima completa.
    const mainCanceled = !!main && main.status === 'CANCELED' && !mainRestored;
    let feeCreated = false;
    if (feeCents > 0 && !fee && !mainCanceled) {
      feeCreated = true;
      const feeCat = (await this.categories.findBySystemKey(tenantId, 'expense.fees'))?.id;
      if (!feeCat) throw new Error('Categoria de taxas (expense.fees) não encontrada.');
      const createFee = (paidAt: string) =>
        this.entries.createSystemEntry(tenantId, {
          kind: 'EXPENSE',
          source,
          sourceRef: `${paymentId}:fee`,
          description: `Taxa Asaas — ${description}`.slice(0, 255),
          amountCents: feeCents,
          competenceDate: paidOn,
          accountId,
          categoryId: feeCat,
          paymentMethod: method,
          documentNumber: paymentId,
          splits: splitFee,
          paid: { paidAt, paymentMethod: method },
        });
      try {
        await createFee(paidOn);
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
        await createFee(fmtDay(todayDay())!);
      }
    }
    if (main) {
      if (restored || feeCreated) await this.record(tenantId, paymentId, 'BRIDGE_OK', { outcome: restored ? 'restored' : 'fee', feeCents });
      return restored ? { paymentId, outcome: 'restored' } : { paymentId, outcome: feeCreated ? 'created' : 'unchanged' };
    }
    await this.record(tenantId, paymentId, 'BRIDGE_OK', { outcome: 'created', source, grossCents: gross, feeCents, note });
    this.logger.log(`Ponte: pagamento ${paymentId} lançado (${BRL(gross)}${feeCents ? `, taxa ${BRL(feeCents)}` : ''})`);
    return { paymentId, outcome: 'created' };
  }

  /* ───────────── Estorno, chargeback, remoção ───────────── */

  private async ensureReversed(
    tenantId: string,
    paymentId: string,
    source: Source,
    accountId: string,
    rows: TxRow[],
    main: { id: string; status: string; paidAt: Date | null } | null,
    fee: { id: string; status: string; paidAt: Date | null } | null,
    refund: { id: string; status: string } | null,
  ): Promise<BridgeResult> {
    if (!main || main.status === 'CANCELED') return { paymentId, outcome: 'unchanged' };
    if (refund && refund.status !== 'CANCELED') return { paymentId, outcome: 'unchanged' };

    const why = rows.map((r) => r.status).join(', ');
    const reason = `${CANCEL_PREFIX} cobrança ${why === 'REFUNDED' ? 'estornada' : why.startsWith('CHARGEBACK') || why.includes('CHARGEBACK') ? 'com chargeback' : why === 'DELETED' ? 'removida' : 'não confirmada'} (${why})`;
    if (main.status === 'PAID' && (await this.tryCancel(tenantId, main.id, reason))) {
      if (fee && fee.status === 'PAID') await this.tryCancel(tenantId, fee.id, reason);
      await this.record(tenantId, paymentId, 'BRIDGE_OK', { outcome: 'canceled', reason });
      return { paymentId, outcome: 'canceled' };
    }
    if (main.status !== 'PAID') {
      // Lançamento ainda em aberto (não pago): só cancelar.
      await this.tryCancel(tenantId, main.id, reason);
      return { paymentId, outcome: 'canceled' };
    }

    // Período fechado (ou lançamento conciliado): despesa de estorno no mês corrente.
    const full = await this.prisma.ledgerEntry.findFirstOrThrow({ where: { id: main.id } });
    const cat = (await this.categories.findBySystemKey(tenantId, 'expense.other'))?.id ?? (await this.categories.findBySystemKey(tenantId, 'expense.fees'))?.id;
    if (!cat) throw new Error('Categoria de despesa não encontrada para lançar o estorno.');
    const splits = await this.prisma.ledgerEntrySplit.findMany({ where: { entryId: main.id }, select: { costCenterId: true, amountCents: true } });
    // Um estorno anterior desfeito (cobrança voltou a valer) não impede o novo.
    await this.entries.releaseCanceledRef(tenantId, source, `${paymentId}:refund`);
    await this.entries.createSystemEntry(tenantId, {
      kind: 'EXPENSE',
      source,
      sourceRef: `${paymentId}:refund`,
      description: `Estorno — ${full.description}`.slice(0, 255),
      amountCents: full.amountCents,
      competenceDate: fmtDay(todayDay())!,
      accountId,
      categoryId: cat,
      paymentMethod: full.paymentMethod ?? 'OTHER',
      documentNumber: paymentId,
      notes: `${reason}. Receita original de ${brDate(fmtDay(full.paidAt)!)} em período fechado.`.slice(0, 500),
      splits,
      paid: { paidAt: fmtDay(todayDay())! },
    });
    await this.record(tenantId, paymentId, 'BRIDGE_OK', { outcome: 'reversed', reason });
    return { paymentId, outcome: 'reversed' };
  }

  /** Cancela com motivo; `false` quando o período está fechado ou o lançamento já foi conciliado. */
  private async tryCancel(tenantId: string, entryId: string, reason: string): Promise<boolean> {
    try {
      await this.entries.cancel(tenantId, 'sistema', entryId, { reason: reason.slice(0, 255) });
      return true;
    } catch (e) {
      if (e instanceof ConflictException) return false;
      throw e;
    }
  }

  /** Desfaz o cancelamento feito pela ponte (restauração da cobrança). */
  private async restore(tenantId: string, entryId: string, paidAt: Date | null): Promise<boolean> {
    const e = await this.prisma.ledgerEntry.findFirst({ where: { id: entryId, tenantId } });
    if (!e) return false;
    if (paidAt && (await this.period.isClosed(tenantId, e.accountId, paidAt))) {
      this.logger.warn(`Ponte: lançamento ${entryId} segue cancelado (período fechado)`);
      return false;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerEntry.update({ where: { id: entryId }, data: { status: 'PAID', canceledAt: null, cancelReason: null } });
      await this.audit.record(
        { tenantId, actor: null, module: 'ledger', entityType: 'LedgerEntry', entityId: entryId, action: 'RESTORE', before: { status: 'CANCELED' }, after: { status: 'PAID' }, meta: { origin: 'asaas-bridge' } },
        tx,
      );
    });
    return true;
  }

  /* ───────────── Histórico e situação ───────────── */

  /** Ids de pagamentos Asaas com data de pagamento (ou criação) dentro do período. */
  async paymentIdsInPeriod(tenantId: string, from: string, to: string): Promise<string[]> {
    const toEnd = new Date(`${to}T23:59:59.999Z`);
    const txs = await this.prisma.financialTransaction.findMany({
      where: { tenantId, asaasPaymentId: { not: null }, status: { not: 'PENDING' }, createdAt: { lte: toEnd } },
      select: { asaasPaymentId: true, createdAt: true, rawPayloadRef: true },
    });
    const ids = new Set<string>();
    for (const t of txs) {
      const ref = (t.rawPayloadRef && typeof t.rawPayloadRef === 'object' ? t.rawPayloadRef : {}) as Record<string, unknown>;
      const day = ymd(ref.paymentDate) ?? fmtDay(t.createdAt)!;
      if (day >= from && day <= to && t.asaasPaymentId) ids.add(t.asaasPaymentId);
    }
    return [...ids];
  }

  async backfill(tenantId: string, from: string, to: string, actor: { id: string }) {
    parseDay(from);
    parseDay(to);
    const ids = await this.paymentIdsInPeriod(tenantId, from, to);
    const totals: Record<BridgeOutcome, number> = { created: 0, unchanged: 0, canceled: 0, reversed: 0, restored: 0, skipped: 0, error: 0 };
    let skippedReason: string | null = null;
    for (const id of ids) {
      const r = await this.syncPayment(tenantId, id);
      totals[r.outcome] += 1;
      if (r.outcome === 'skipped' && r.detail?.startsWith('sem conta')) skippedReason = r.detail;
    }
    const summary = { from, to, payments: ids.length, ...totals };
    try {
      await this.audit.record({ tenantId, actor: { id: actor.id }, module: 'ledger', entityType: BRIDGE_ENTITY, entityId: tenantId, action: 'BRIDGE_BACKFILL', meta: summary });
    } catch (e) {
      this.logger.warn(`Auditoria do backfill falhou: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { ...summary, warning: skippedReason };
  }

  async status(tenantId: string) {
    const cfg = await this.settings.get(tenantId);
    const gateway = cfg.gatewayAccountId
      ? await this.prisma.ledgerAccount.findFirst({ where: { id: cfg.gatewayAccountId, tenantId, kind: 'GATEWAY', archivedAt: null }, select: { id: true, name: true } })
      : null;

    const confirmed = await this.prisma.financialTransaction.findMany({
      where: { tenantId, status: 'CONFIRMED', asaasPaymentId: { not: null } },
      select: { asaasPaymentId: true, amountCents: true },
    });
    const ids = [...new Set(confirmed.map((t) => t.asaasPaymentId!))];
    const booked = new Set<string>();
    for (let i = 0; i < ids.length; i += 1000) {
      const found = await this.prisma.ledgerEntry.findMany({
        where: { tenantId, source: { in: ['ASAAS', 'EVENT'] }, sourceRef: { in: ids.slice(i, i + 1000) } },
        select: { sourceRef: true },
      });
      for (const f of found) if (f.sourceRef) booked.add(f.sourceRef);
    }
    const pendingIds = ids.filter((id) => !booked.has(id));

    const last = await this.prisma.auditLog.findFirst({
      where: { tenantId, entityType: BRIDGE_ENTITY, action: { in: ['BRIDGE_OK', 'BRIDGE_BACKFILL'] } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const errorsRaw = await this.prisma.auditLog.findMany({
      where: { tenantId, entityType: BRIDGE_ENTITY, action: 'BRIDGE_ERROR' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { entityId: true, meta: true, createdAt: true },
    });
    const pendingSet = new Set(pendingIds);
    const seen = new Set<string>();
    const errors = errorsRaw
      .filter((e) => {
        if (!pendingSet.has(e.entityId) || seen.has(e.entityId)) return false;
        seen.add(e.entityId);
        return true;
      })
      .slice(0, 20)
      .map((e) => ({ paymentId: e.entityId, message: ((e.meta as { message?: string } | null)?.message ?? 'Erro').toString(), at: e.createdAt }));

    const entriesCount = await this.prisma.ledgerEntry.count({ where: { tenantId, source: { in: ['ASAAS', 'EVENT'] } } });
    return {
      configured: !!gateway,
      gatewayAccountId: gateway?.id ?? null,
      gatewayAccountName: gateway?.name ?? null,
      lastSyncAt: last?.createdAt ?? null,
      pendingCount: gateway ? pendingIds.length : 0,
      pendingCents: gateway ? confirmed.filter((t) => pendingSet.has(t.asaasPaymentId!)).reduce((a, t) => a + t.amountCents, 0) : 0,
      entriesCount,
      errors: gateway ? errors : [],
    };
  }
}
