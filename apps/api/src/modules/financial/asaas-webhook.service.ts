import { createHash, timingSafeEqual } from 'node:crypto';
import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Logger,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { Prisma, Tenant } from '@prisma/client';
import { AsaasLedgerBridgeService } from '../ledger/bridge/asaas-ledger-bridge.service';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizeCpf, isValidCpfDigits } from '../../common/cpf';
import { TenantCredentialsService } from '../tenants/tenant-credentials.service';
import { AsaasClient } from './asaas/asaas.client';
import { AsaasSubscriptionDurationSyncService } from './asaas-subscription-duration-sync.service';
import type { AsaasCustomerResponse } from './asaas/asaas.types';
import { buildWebhookIdempotencyKey } from './asaas-webhook-idempotency';
import { parsePaymentLinkExternalReference } from './payment-link-external-reference';
import {
  paymentAsaasMetaPatch,
  type AsaasPaymentWebhookFields,
} from './asaas-payment-meta.patch';
import { isMediaPhotoExternalReference } from '../media/photos/offer/media-photo-external-reference';
import { MediaPhotoOrdersService } from '../media/photos/offer/media-photo-orders.service';
import { EventOrdersService } from '../events/event-orders.service';
import { parseEventOrderExternalReference } from '../events/event-order-external-reference';
import {
  PAYMENT_STATUS_EVENTS,
  isOlderThanAppliedStatusEvent,
  nextPaymentStatus,
  statusEventPatch,
  webhookEventAt,
} from './asaas-payment-status';
import {
  expireLinksOfOldEmail,
  replaceContactWithoutHistory,
} from './payer-contact.util';
import {
  subscriptionEndOfDay,
  subscriptionStatusFromAsaas,
  validYmd,
} from './subscription-status';

/** Payload webhook Asaas v3 (campos usados pelo handler). */
export interface AsaasWebhookBody {
  id?: string;
  event?: string;
  /** Data do evento, `"AAAA-MM-DD HH:mm:ss"`. */
  dateCreated?: string;
  payment?: {
    id?: string;
    status?: string;
    value?: number;
    customer?: string;
    externalReference?: string;
    billingType?: string;
    subscription?: string;
    description?: string;
    paymentLink?: string;
    installmentNumber?: number | null;
    clientPaymentDate?: string | null;
    paymentDate?: string | null;
    confirmedDate?: string | null;
    deleted?: boolean;
  };
  subscription?: {
    id?: string;
    customer?: string;
    status?: string;
    deleted?: boolean;
    endDate?: string | null;
  };
}

/** Status local que muda a assinatura (texto livre; ver `subscription-status.ts`). */
interface SubscriptionLifecyclePatch {
  status?: string;
  currentPeriodEnd?: Date;
}

/** Plano criado sob demanda quando a igreja não tem nenhum ativo. */
export const DEFAULT_SUBSCRIPTION_PLAN_NAME = 'Contribuição mensal';

function isPrismaUniqueViolation(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}

/**
 * Comparação em tempo constante: os dois lados viram digests SHA-256 do mesmo
 * tamanho, então um token de tamanho diferente não sai antes.
 */
function webhookTokenMatches(
  received: string | undefined,
  expected: string,
): boolean {
  if (typeof received !== 'string') {
    return false;
  }
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(received), digest(expected));
}

/** Grava o evento para deduplicação; `false` se já existia (P2002). */
async function recordWebhookEvent(
  tx: Prisma.TransactionClient,
  data: Prisma.FinancialWebhookEventUncheckedCreateInput,
): Promise<boolean> {
  try {
    await tx.financialWebhookEvent.create({ data });
    return true;
  } catch (e) {
    if (isPrismaUniqueViolation(e)) {
      return false;
    }
    throw e;
  }
}

function mergeRawPayloadRef(
  current: Prisma.JsonValue | null | undefined,
  patch: Record<string, unknown>,
): Prisma.InputJsonValue {
  const base =
    current !== null &&
    current !== undefined &&
    typeof current === 'object' &&
    !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
  return { ...base, ...patch } as Prisma.InputJsonValue;
}

function paymentSourcePatch(
  externalReference: string | undefined,
): Record<string, unknown> {
  if (!externalReference?.trim()) {
    return {};
  }
  const parsed = parsePaymentLinkExternalReference(externalReference.trim());
  if (parsed) {
    return {
      linkTracking: {
        tenantSlug: parsed.tenantSlug,
        sourceKey: parsed.sourceKey,
      },
    };
  }
  return { asaasPaymentExternalReference: externalReference };
}

function buildPaymentRawPayloadPatch(
  externalReference: string | undefined,
  payment: AsaasWebhookBody['payment'] | undefined,
): Record<string, unknown> {
  return {
    ...paymentSourcePatch(externalReference),
    ...paymentAsaasMetaPatch(payment as AsaasPaymentWebhookFields | undefined),
  };
}

@Injectable()
export class AsaasWebhookService {
  private readonly logger = new Logger(AsaasWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantCredentials: TenantCredentialsService,
    private readonly asaas: AsaasClient,
    private readonly subscriptionDurationSync: AsaasSubscriptionDurationSyncService,
    @Inject(forwardRef(() => EventOrdersService))
    private readonly eventOrders: EventOrdersService,
    @Optional() private readonly ledgerBridge?: AsaasLedgerBridgeService,
    @Optional()
    @Inject(forwardRef(() => MediaPhotoOrdersService))
    private readonly mediaPhotoOrders?: MediaPhotoOrdersService,
  ) {}

  verifyToken(
    headerToken: string | undefined,
    encryptedToken: string | null,
  ): void {
    if (!encryptedToken) {
      throw new UnauthorizedException('Webhook não configurado');
    }
    const expected = this.tenantCredentials.getDecryptedWebhookToken(
      encryptedToken,
    );
    if (!webhookTokenMatches(headerToken, expected)) {
      throw new UnauthorizedException('Token inválido');
    }
  }

  async processRawBody(
    raw: unknown,
    idempotencyKeyFromHeader: string | undefined,
    tenant: Tenant,
  ): Promise<{ ok: true; duplicate: boolean }> {
    const result = await this.processEvent(raw, idempotencyKeyFromHeader, tenant);
    this.notifyLedgerBridge(tenant.id, raw);
    return result;
  }

  /**
   * Avisa a ponte do livro-caixa depois do commit. Não aguardado e sem rejeição possível:
   * a ponte registra os próprios erros e o backfill refaz o que faltar.
   */
  private notifyLedgerBridge(tenantId: string, raw: unknown): void {
    const body = raw as AsaasWebhookBody;
    const paymentId = body?.payment?.id;
    if (!this.ledgerBridge || !paymentId || !String(body.event ?? '').startsWith('PAYMENT_')) {
      return;
    }
    try {
      void this.ledgerBridge.syncPayment(tenantId, paymentId).catch(() => undefined);
    } catch {
      /* a ponte nunca derruba o webhook */
    }
  }

  private async processEvent(
    raw: unknown,
    idempotencyKeyFromHeader: string | undefined,
    tenant: Tenant,
  ): Promise<{ ok: true; duplicate: boolean }> {
    const body = raw as AsaasWebhookBody;
    const tenantId = tenant.id;
    const eventType = body.event ?? 'UNKNOWN';

    const idempotencyKey = buildWebhookIdempotencyKey(
      tenantId,
      idempotencyKeyFromHeader,
      body,
    );

    const existing = await this.prisma.financialWebhookEvent.findUnique({
      where: { idempotencyKey },
    });
    if (existing) {
      await this.maybeSyncSubscriptionEndFromPaymentOnDuplicate(
        tenant,
        body,
        eventType,
      );
      return { ok: true, duplicate: true };
    }

    switch (eventType) {
      case 'PAYMENT_RECEIVED':
      case 'PAYMENT_CONFIRMED':
        return this.handlePaymentReceivedOrConfirmed(raw, body, tenant, {
          idempotencyKey,
          eventType,
        });
      case 'PAYMENT_CREATED':
        return this.handlePaymentCreated(raw, body, tenant, idempotencyKey);
      case 'SUBSCRIPTION_CREATED':
        return this.handleSubscriptionCreated(raw, body, tenant, idempotencyKey);
      case 'SUBSCRIPTION_UPDATED':
      case 'SUBSCRIPTION_INACTIVATED':
      case 'SUBSCRIPTION_DELETED':
        return this.handleSubscriptionCreated(
          raw,
          body,
          tenant,
          idempotencyKey,
          eventType,
        );
      default:
        if (PAYMENT_STATUS_EVENTS.has(eventType)) {
          return this.handlePaymentStatusEvent(
            raw,
            body,
            tenant,
            idempotencyKey,
            eventType,
          );
        }
        return this.handleUnknownEvent(raw, body, tenantId, idempotencyKey, eventType);
    }
  }

  private async handlePaymentReceivedOrConfirmed(
    raw: unknown,
    body: AsaasWebhookBody,
    tenant: Tenant,
    ctx: { idempotencyKey: string; eventType: string },
  ): Promise<{ ok: true; duplicate: boolean }> {
    const paymentId = body.payment?.id;
    const customerId = body.payment?.customer;
    if (!paymentId) {
      throw new BadRequestException('Payload sem payment.id');
    }
    if (!customerId) {
      throw new BadRequestException('Payload sem payment.customer');
    }

    const customer = await this.fetchAsaasCustomer(tenant, customerId);

    const shouldConfirm =
      ctx.eventType === 'PAYMENT_RECEIVED' ||
      ctx.eventType === 'PAYMENT_CONFIRMED' ||
      body.payment?.status === 'RECEIVED' ||
      body.payment?.status === 'CONFIRMED';

    const combinedPatch = buildPaymentRawPayloadPatch(
      body.payment?.externalReference,
      body.payment,
    );

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      try {
        await tx.financialWebhookEvent.create({
          data: {
            tenantId: tenant.id,
            idempotencyKey: ctx.idempotencyKey,
            eventType: ctx.eventType,
            paymentId,
            payload: raw as object,
          },
        });
      } catch (e) {
        if (isPrismaUniqueViolation(e)) {
          return 'duplicate' as const;
        }
        throw e;
      }

      const payer = await this.upsertPayerFromAsaasCustomer(
        tx,
        tenant.id,
        customerId,
        customer,
        paymentId,
      );

      const internalSubId = body.payment?.subscription?.trim()
        ? await this.syncSubscriptionByAsaasId(
            tx,
            tenant.id,
            customerId,
            body.payment.subscription.trim(),
            payer?.id ?? null,
          )
        : null;

      if (shouldConfirm) {
        const eventAt = webhookEventAt(body.dateCreated);
        const rows = await tx.financialTransaction.findMany({
          where: { tenantId: tenant.id, asaasPaymentId: paymentId },
        });
        for (const row of rows) {
          // Estorno é final, e um pagamento entregue fora de ordem (anterior ao
          // estorno ou chargeback já aplicado) não volta a confirmar.
          const keepStatus =
            row.status === 'REFUNDED' ||
            isOlderThanAppliedStatusEvent(row.rawPayloadRef, eventAt);
          if (keepStatus) {
            this.logger.warn(
              `Webhook ${ctx.eventType}: transação ${row.id} fica ${row.status} (evento anterior ao último aplicado ou estorno)`,
            );
          }
          const nextRef = mergeRawPayloadRef(row.rawPayloadRef, {
            ...combinedPatch,
            ...(keepStatus ? {} : statusEventPatch(ctx.eventType, eventAt)),
          });
          await tx.financialTransaction.update({
            where: { id: row.id },
            data: {
              ...(keepStatus ? {} : { status: 'CONFIRMED' }),
              payerProfileId: payer?.id ?? row.payerProfileId,
              subscriptionId: internalSubId ?? row.subscriptionId,
              rawPayloadRef: nextRef,
            },
          });
        }
        if (rows.length === 0) {
          const externalReference = body.payment?.externalReference?.trim();
          if (
            externalReference &&
            (parseEventOrderExternalReference(externalReference) ||
              isMediaPhotoExternalReference(externalReference))
          ) {
            // A transação de pedido (evento ou fotos) nasce com o pedido.
            this.logger.warn(
              `Webhook ${ctx.eventType}: sem financial_transactions para payment ${paymentId} (pedido de evento ou de fotos)`,
            );
          } else {
            // Pagamento entregue antes do PAYMENT_CREATED (envio não sequencial):
            // cria a transação já confirmada; o PAYMENT_CREATED tardio só a completa.
            const value = body.payment?.value;
            await tx.financialTransaction.create({
              data: {
                tenantId: tenant.id,
                asaasPaymentId: paymentId,
                payerProfileId: payer?.id ?? null,
                subscriptionId: internalSubId,
                type: 'PAYMENT_CREATED',
                amountCents:
                  value !== undefined && value !== null
                    ? Math.round(Number(value) * 100)
                    : 0,
                status: 'CONFIRMED',
                billingType: body.payment?.billingType ?? 'UNDEFINED',
                rawPayloadRef: mergeRawPayloadRef(null, {
                  ...combinedPatch,
                  ...statusEventPatch(ctx.eventType, eventAt),
                }),
              },
            });
            this.logger.warn(
              `Webhook ${ctx.eventType}: payment ${paymentId} chegou antes do PAYMENT_CREATED; transação criada como confirmada`,
            );
          }
        }
      } else if (payer) {
        await tx.financialTransaction.updateMany({
          where: { tenantId: tenant.id, asaasPaymentId: paymentId },
          data: { payerProfileId: payer.id },
        });
      }
      return 'processed' as const;
    });

    if (txOutcome === 'duplicate') {
      await this.maybeSyncSubscriptionEndFromPayment(tenant, body.payment);
      if (shouldConfirm) {
        await this.fulfillEventOrdersForPayment(tenant.id, paymentId);
        await this.mediaPhotoOrders?.afterPaymentConfirmed(tenant.id, paymentId);
      }
      return { ok: true, duplicate: true };
    }
    await this.maybeSyncSubscriptionEndFromPayment(tenant, body.payment);
    if (shouldConfirm) {
      await this.fulfillEventOrdersForPayment(tenant.id, paymentId);
      await this.mediaPhotoOrders?.afterPaymentConfirmed(tenant.id, paymentId);
    }
    return { ok: true, duplicate: false };
  }

  private async fulfillEventOrdersForPayment(
    tenantId: string,
    paymentId: string,
  ): Promise<void> {
    const txs = await this.prisma.financialTransaction.findMany({
      where: {
        tenantId,
        asaasPaymentId: paymentId,
        eventOrderId: { not: null },
        status: 'CONFIRMED',
      },
      select: { eventOrderId: true },
    });
    const orderIds = [
      ...new Set(
        txs
          .map((row) => row.eventOrderId)
          .filter((id): id is string => id != null),
      ),
    ];
    if (orderIds.length > 0) {
      await this.eventOrders.afterTransactionsConfirmed(tenantId, orderIds);
    }
  }

  private async handlePaymentCreated(
    raw: unknown,
    body: AsaasWebhookBody,
    tenant: Tenant,
    idempotencyKey: string,
  ): Promise<{ ok: true; duplicate: boolean }> {
    const paymentId = body.payment?.id;
    const customerId = body.payment?.customer;
    if (!paymentId) {
      throw new BadRequestException('Payload sem payment.id');
    }
    if (!customerId) {
      throw new BadRequestException('Payload sem payment.customer');
    }

    const customer = await this.fetchAsaasCustomer(tenant, customerId);
    const value = body.payment?.value;
    const amountCents =
      value !== undefined && value !== null
        ? Math.round(Number(value) * 100)
        : 0;
    const billingType = body.payment?.billingType ?? 'UNDEFINED';
    const combinedPatch = buildPaymentRawPayloadPatch(
      body.payment?.externalReference,
      body.payment,
    );

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      try {
        await tx.financialWebhookEvent.create({
          data: {
            tenantId: tenant.id,
            idempotencyKey,
            eventType: 'PAYMENT_CREATED',
            paymentId,
            payload: raw as object,
          },
        });
      } catch (e) {
        if (isPrismaUniqueViolation(e)) {
          return 'duplicate' as const;
        }
        throw e;
      }

      const payer = await this.upsertPayerFromAsaasCustomer(
        tx,
        tenant.id,
        customerId,
        customer,
        paymentId,
      );

      const internalSubId = body.payment?.subscription?.trim()
        ? await this.syncSubscriptionByAsaasId(
            tx,
            tenant.id,
            customerId,
            body.payment.subscription.trim(),
            payer?.id ?? null,
          )
        : null;

      const existing = await tx.financialTransaction.findFirst({
        where: { tenantId: tenant.id, asaasPaymentId: paymentId },
      });

      if (existing) {
        const nextRef = mergeRawPayloadRef(existing.rawPayloadRef, combinedPatch);
        await tx.financialTransaction.update({
          where: { id: existing.id },
          data: {
            payerProfileId: payer?.id ?? existing.payerProfileId,
            subscriptionId: internalSubId ?? existing.subscriptionId,
            rawPayloadRef: nextRef,
          },
        });
        return;
      }
      // A transação do pedido de fotos nasce com o pedido, com o tipo que a ponte usa na categoria.
      if (isMediaPhotoExternalReference(body.payment?.externalReference)) return;

      await tx.financialTransaction.create({
        data: {
          tenantId: tenant.id,
          asaasPaymentId: paymentId,
          payerProfileId: payer?.id ?? null,
          subscriptionId: internalSubId,
          type: 'PAYMENT_CREATED',
          amountCents,
          status: 'PENDING',
          billingType,
          rawPayloadRef: mergeRawPayloadRef(null, combinedPatch),
        },
      });
      return 'processed' as const;
    });

    if (txOutcome === 'duplicate') {
      await this.maybeSyncSubscriptionEndFromPayment(tenant, body.payment);
      return { ok: true, duplicate: true };
    }
    await this.maybeSyncSubscriptionEndFromPayment(tenant, body.payment);
    return { ok: true, duplicate: false };
  }

  /**
   * Eventos de assinatura (`SUBSCRIPTION_CREATED/UPDATED/INACTIVATED/DELETED`):
   * grava status e fim (`endDate`) em `financial_subscriptions`. Assinatura já
   * conhecida é atualizada sem consultar o cliente no Asaas; desconhecida só é
   * criada (com o pagador) quando o evento a deixa ativa ou é a criação.
   */
  private async handleSubscriptionCreated(
    raw: unknown,
    body: AsaasWebhookBody,
    tenant: Tenant,
    idempotencyKey: string,
    eventType = 'SUBSCRIPTION_CREATED',
  ): Promise<{ ok: true; duplicate: boolean }> {
    const customerId = body.subscription?.customer;
    if (!customerId) {
      throw new BadRequestException('Payload sem subscription.customer');
    }

    const subscriptionId = body.subscription?.id ?? null;
    const asaasSubId = subscriptionId?.trim() || null;
    const endYmd = validYmd(body.subscription?.endDate);
    const lifecycle: SubscriptionLifecyclePatch = {
      status: subscriptionStatusFromAsaas(eventType, body.subscription),
      ...(endYmd ? { currentPeriodEnd: subscriptionEndOfDay(endYmd) } : {}),
    };

    const known = asaasSubId
      ? await this.prisma.financialSubscription.findUnique({
          where: { asaasSubscriptionId: asaasSubId },
          select: { id: true },
        })
      : null;
    const createIfMissing =
      eventType === 'SUBSCRIPTION_CREATED' || lifecycle.status === 'ACTIVE';
    const customer =
      known || !createIfMissing
        ? null
        : await this.fetchAsaasCustomer(tenant, customerId);

    const txOutcome = await this.prisma.$transaction(async (tx) => {
      const recorded = await recordWebhookEvent(tx, {
        tenantId: tenant.id,
        idempotencyKey,
        eventType,
        paymentId: subscriptionId,
        payload: raw as object,
      });
      if (!recorded) {
        return 'duplicate' as const;
      }

      const payer = customer
        ? await this.upsertPayerFromAsaasCustomer(
            tx,
            tenant.id,
            customerId,
            customer,
          )
        : null;
      if (asaasSubId && (known || customer)) {
        await this.syncSubscriptionByAsaasId(
          tx,
          tenant.id,
          customerId,
          asaasSubId,
          payer?.id ?? null,
          lifecycle,
        );
      } else if (asaasSubId) {
        this.logger.warn(
          `Webhook ${eventType}: assinatura ${asaasSubId} desconhecida e não ativa; só registrada`,
        );
      }
      return 'processed' as const;
    });

    if (txOutcome === 'duplicate') {
      return { ok: true, duplicate: true };
    }
    return { ok: true, duplicate: false };
  }

  /**
   * Atraso, remoção, restauração, estorno e chargeback: atualiza o status das
   * `financial_transactions` da cobrança (sem GET no Asaas).
   *
   * Pedido de evento: só a transação muda. O pedido não é cancelado nem tem o
   * estoque devolvido aqui, e bilhete já emitido não é cancelado: PIX/boleto
   * vencido ainda pode ser pago, e cobrança removida pode ser restaurada.
   */
  private async handlePaymentStatusEvent(
    raw: unknown,
    body: AsaasWebhookBody,
    tenant: Tenant,
    idempotencyKey: string,
    eventType: string,
  ): Promise<{ ok: true; duplicate: boolean }> {
    const paymentId = body.payment?.id;
    if (!paymentId) {
      throw new BadRequestException('Payload sem payment.id');
    }
    const eventAt = webhookEventAt(body.dateCreated);
    const metaPatch = buildPaymentRawPayloadPatch(
      body.payment?.externalReference,
      body.payment,
    );

    const outcome = await this.prisma.$transaction(async (tx) => {
      const recorded = await recordWebhookEvent(tx, {
        tenantId: tenant.id,
        idempotencyKey,
        eventType,
        paymentId,
        payload: raw as object,
      });
      if (!recorded) {
        return null;
      }

      const rows = await tx.financialTransaction.findMany({
        where: { tenantId: tenant.id, asaasPaymentId: paymentId },
      });
      if (rows.length === 0) {
        this.logger.warn(
          `Webhook ${eventType}: sem financial_transactions para payment ${paymentId}`,
        );
      }
      const orderChanges: Array<{ orderId: string; from: string; to: string }> =
        [];
      for (const row of rows) {
        const next = isOlderThanAppliedStatusEvent(row.rawPayloadRef, eventAt)
          ? null
          : nextPaymentStatus(eventType, body.payment?.status, row.status);
        await tx.financialTransaction.update({
          where: { id: row.id },
          data: {
            ...(next ? { status: next } : {}),
            rawPayloadRef: mergeRawPayloadRef(row.rawPayloadRef, {
              ...metaPatch,
              ...(next ? statusEventPatch(eventType, eventAt) : {}),
            }),
          },
        });
        if (next && row.eventOrderId) {
          orderChanges.push({
            orderId: row.eventOrderId,
            from: row.status,
            to: next,
          });
        }
      }
      return orderChanges;
    });

    if (outcome === null) {
      return { ok: true, duplicate: true };
    }
    for (const change of outcome) {
      this.logger.warn(
        `Pagamento ${paymentId} do pedido de evento ${change.orderId}: ${change.from} → ${change.to} (${eventType}); pedido e bilhetes não foram alterados`,
      );
    }
    return { ok: true, duplicate: false };
  }

  /**
   * Reenvio do mesmo `evt_...` no painel Asaas: evento já está em financial_webhook_events,
   * mas o PUT endDate na assinatura pode nunca ter corrido (deploy antigo, falha transitória).
   */
  private async maybeSyncSubscriptionEndFromPaymentOnDuplicate(
    tenant: Tenant,
    body: AsaasWebhookBody,
    eventType: string,
  ): Promise<void> {
    if (
      eventType !== 'PAYMENT_RECEIVED' &&
      eventType !== 'PAYMENT_CONFIRMED' &&
      eventType !== 'PAYMENT_CREATED'
    ) {
      return;
    }
    await this.maybeSyncSubscriptionEndFromPayment(tenant, body.payment);
  }

  /**
   * Após checkout via link RECURRENT, o Asaas cria assinatura sem "data de fim" no painel;
   * alinha com `subscriptionDurationMonths` do link guardado em `financial_payment_links`.
   */
  private async maybeSyncSubscriptionEndFromPayment(
    tenant: Tenant,
    payment: AsaasWebhookBody['payment'] | undefined,
  ): Promise<void> {
    const subId = payment?.subscription?.trim();
    const linkId = payment?.paymentLink?.trim();
    if (!subId || !linkId) {
      this.logger.warn(
        `Webhook sem subscription/paymentLink — não envia PUT endDate (sub=${subId || '—'}, link=${linkId || '—'})`,
      );
      return;
    }
    try {
      const result = await this.subscriptionDurationSync.applyFromPaymentLink(
        tenant,
        subId,
        linkId,
      );
      if (!result.applied) {
        this.logger.warn(
          `PUT endDate não aplicado (sub=${subId}, link=${linkId}, tenant=${tenant.slug})`,
        );
      }
    } catch (e) {
      this.logger.warn(
        `Sync endDate assinatura ${subId} falhou (retry Asaas): ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Eventos não mapeados: apenas dedup na tabela de webhooks (sem GET Asaas). */
  private async handleUnknownEvent(
    raw: unknown,
    body: AsaasWebhookBody,
    tenantId: string,
    idempotencyKey: string,
    eventType: string,
  ): Promise<{ ok: true; duplicate: boolean }> {
    const txOutcome = await this.prisma.$transaction(async (tx) => {
      try {
        await tx.financialWebhookEvent.create({
          data: {
            tenantId,
            idempotencyKey,
            eventType,
            paymentId: body.payment?.id ?? body.subscription?.id ?? null,
            payload: raw as object,
          },
        });
      } catch (e) {
        if (isPrismaUniqueViolation(e)) {
          return 'duplicate' as const;
        }
        throw e;
      }
      return 'processed' as const;
    });
    if (txOutcome === 'duplicate') {
      return { ok: true, duplicate: true };
    }
    return { ok: true, duplicate: false };
  }

  /**
   * Garante `financial_subscriptions` para um `sub_…` do Asaas, usando o primeiro
   * `financial_plans` ativo do tenant como plano de referência (criado sob
   * demanda se faltar). Status e fim só mudam por `lifecycle` (eventos de
   * assinatura); eventos de cobrança não reativam assinatura encerrada.
   * `DELETED` é final.
   */
  private async syncSubscriptionByAsaasId(
    tx: Prisma.TransactionClient,
    tenantId: string,
    asaasCustomerId: string,
    asaasSubscriptionId: string,
    payerProfileId: string | null,
    lifecycle: SubscriptionLifecyclePatch = {},
  ): Promise<string | null> {
    const trimmed = asaasSubscriptionId.trim();
    if (!trimmed) {
      return null;
    }

    const existing = await tx.financialSubscription.findUnique({
      where: { asaasSubscriptionId: trimmed },
      select: { id: true, tenantId: true, status: true },
    });
    if (existing && existing.tenantId !== tenantId) {
      this.logger.warn(
        `Assinatura Asaas ${trimmed} pertence a outra igreja; webhook do tenant ${tenantId} ignorado para ela`,
      );
      return null;
    }

    const statusUpdate =
      lifecycle.status && existing?.status !== 'DELETED'
        ? { status: lifecycle.status }
        : {};
    const endUpdate = lifecycle.currentPeriodEnd
      ? { currentPeriodEnd: lifecycle.currentPeriodEnd }
      : {};

    if (existing) {
      await tx.financialSubscription.update({
        where: { id: existing.id },
        data: {
          ...(payerProfileId ? { payerProfileId } : {}),
          ...statusUpdate,
          ...endUpdate,
        },
      });
      return existing.id;
    }

    const planId = await this.resolveSubscriptionPlanId(tx, tenantId);
    // upsert: outra entrega simultânea pode ter criado a mesma assinatura.
    const row = await tx.financialSubscription.upsert({
      where: { asaasSubscriptionId: trimmed },
      create: {
        tenantId,
        planId,
        payerProfileId,
        asaasCustomerId,
        asaasSubscriptionId: trimmed,
        status: lifecycle.status ?? 'ACTIVE',
        ...endUpdate,
      },
      update: {
        ...(payerProfileId ? { payerProfileId } : {}),
        ...statusUpdate,
        ...endUpdate,
      },
    });
    return row.id;
  }

  /**
   * Primeiro plano ativo da igreja; sem nenhum, cria o plano padrão (antes só
   * o seed criava, e sem ele a assinatura não era gravada). O lock por igreja
   * evita dois planos em entregas simultâneas.
   */
  private async resolveSubscriptionPlanId(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<string> {
    const findActive = () =>
      tx.financialPlan.findFirst({
        where: { tenantId, isActive: true },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
    const plan = await findActive();
    if (plan) {
      return plan.id;
    }
    const lockKey = `financial_default_plan:${tenantId}`;
    await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS l`;
    const raced = await findActive();
    if (raced) {
      return raced.id;
    }
    const created = await tx.financialPlan.create({
      data: {
        tenantId,
        name: DEFAULT_SUBSCRIPTION_PLAN_NAME,
        description:
          'Criado automaticamente para registrar as assinaturas do Asaas',
        amountCents: 0,
        interval: 'MONTHLY',
      },
      select: { id: true },
    });
    this.logger.log(
      `Tenant ${tenantId}: plano padrão "${DEFAULT_SUBSCRIPTION_PLAN_NAME}" criado para assinaturas do Asaas`,
    );
    return created.id;
  }

  private async fetchAsaasCustomer(
    tenant: Tenant,
    customerId: string,
  ): Promise<AsaasCustomerResponse> {
    if (!tenant.asaasApiKey) {
      throw new BadRequestException('Igreja sem API key Asaas configurada');
    }
    const apiKey = this.tenantCredentials.getDecryptedApiKey(tenant.asaasApiKey);
    return this.asaas.getCustomer({ apiKey, customerId });
  }

  /**
   * Prioridade: match por asaasCustomerId, depois por CPF.
   * Apenas CPF com 11 dígitos válidos (CNPJ / dados incompletos → null, com log).
   */
  private async upsertPayerFromAsaasCustomer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    asaasCustomerId: string,
    c: AsaasCustomerResponse,
    paymentId?: string,
  ): Promise<{ id: string } | null> {
    const cpfDigits = c.cpfCnpj?.replace(/\D/g, '') ?? '';
    if (cpfDigits.length !== 11) {
      this.logger.warn(
        `Cliente Asaas ${asaasCustomerId}: documento não é CPF 11 dígitos; perfil local omitido`,
      );
      return null;
    }
    let cpf: string;
    try {
      cpf = normalizeCpf(cpfDigits);
    } catch {
      return null;
    }
    if (!isValidCpfDigits(cpf)) {
      this.logger.warn(
        `Cliente Asaas ${asaasCustomerId}: CPF inválido; perfil local omitido`,
      );
      return null;
    }

    const email = (c.email ?? '').trim().toLowerCase();
    const name = (c.name ?? '').trim();
    if (!email || !name) {
      this.logger.warn(
        `Cliente Asaas ${asaasCustomerId}: nome ou email ausente; perfil local omitido`,
      );
      return null;
    }

    const phoneRaw = c.phone ?? c.mobilePhone;
    const phone = phoneRaw
      ? phoneRaw.replace(/\D/g, '').slice(0, 20)
      : null;

    let profile = await tx.financialPayerProfile.findFirst({
      where: { tenantId, asaasCustomerId },
    });
    if (!profile) {
      profile = await tx.financialPayerProfile.findFirst({
        where: { tenantId, cpf },
      });
    }

    if (profile) {
      const contact = {
        name,
        email,
        phone: phone || profile.phone,
        asaasCustomerId,
      };
      if (profile.asaasCustomerId === asaasCustomerId) {
        await tx.financialPayerProfile.update({
          where: { id: profile.id },
          data: contact,
        });
        await expireLinksOfOldEmail(tx, profile, email);
        return { id: profile.id };
      }
      // Outro cliente Asaas com o mesmo CPF: o pagamento entra neste pagador, mas o
      // contato só muda se ainda não havia pagamento feito.
      const replaced = await replaceContactWithoutHistory(
        tx,
        profile,
        contact,
        paymentId,
      );
      if (!replaced) {
        this.logger.log(
          `Cliente Asaas ${asaasCustomerId}: pagador ${profile.id} já tem histórico; contato mantido`,
        );
      }
      return { id: profile.id };
    }

    const created = await tx.financialPayerProfile.create({
      data: {
        tenantId,
        cpf,
        name,
        email,
        phone,
        asaasCustomerId,
      },
    });
    return { id: created.id };
  }
}
