import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { maskCpfDigits } from '../../common/mask-cpf';
import { planLabelFromRawPayloadRef } from './asaas-payment-meta.patch';
import { inferSubscriptionMonthsFromDescription } from './infer-subscription-months-from-description';

/** Janela em dias: último pagamento CONFIRMED dentro disto = em dia (MVP). */
export const COTAS_PAID_WINDOW_DAYS = 35;

export type QuotaStatus = 'PAID' | 'OVERDUE' | 'PENDING';

function buildStatusFilter(
  status: QuotaStatus | undefined,
): Prisma.Sql {
  if (!status) {
    return Prisma.empty;
  }
  const days = COTAS_PAID_WINDOW_DAYS;
  switch (status) {
    case 'PENDING':
      return Prisma.sql`AND lc.last_at IS NULL`;
    case 'PAID':
      return Prisma.sql`AND lc.last_at IS NOT NULL AND lc.last_at >= (NOW() AT TIME ZONE 'UTC' - (${days} * INTERVAL '1 day'))`;
    case 'OVERDUE':
      return Prisma.sql`AND lc.last_at IS NOT NULL AND lc.last_at < (NOW() AT TIME ZONE 'UTC' - (${days} * INTERVAL '1 day'))`;
    default:
      return Prisma.empty;
  }
}

/**
 * Transação das cotas (alias `t`): não é de pedido de evento, de contribuição
 * pelas fotos nem de link de ingresso (`sourceKey` `events-…` ou link do módulo EVENTS).
 */
const COTAS_TX_FILTER = Prisma.sql`
  t.event_order_id IS NULL
  AND t.type NOT IN ('EVENT_CHECKOUT', 'MEDIA_PHOTO_PACKAGE')
  AND COALESCE(t.raw_payload_ref->'linkTracking'->>'sourceKey', '') NOT LIKE 'events-%'
  AND NOT EXISTS (
    SELECT 1 FROM financial_payment_links el
    WHERE el.tenant_id = t.tenant_id
      AND el.module = 'EVENTS'
      AND el.provider_link_id = t.raw_payload_ref->>'asaasPaymentLinkId'
  )`;

/**
 * Data do pagamento (alias `t`): `paymentDate` (AAAA-MM-DD) do `raw_payload_ref`,
 * às 12:00 de Brasília (15:00 UTC, como o `created_at`); sem ela, `created_at`.
 */
const TX_PAID_AT = Prisma.sql`COALESCE(
  CASE WHEN t.raw_payload_ref->>'paymentDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    THEN (t.raw_payload_ref->>'paymentDate')::date + TIME '15:00'
  END,
  t.created_at)`;

/**
 * Pagador das cotas (alias `p`): tem assinatura, link do módulo de cotas com o
 * CPF ou transação das cotas. Quem só comprou ingresso fica de fora.
 */
const COTAS_PAYER_FILTER = Prisma.sql`AND (
  EXISTS (
    SELECT 1 FROM financial_subscriptions s
    WHERE s.tenant_id = p.tenant_id AND s.payer_profile_id = p.id
  )
  OR EXISTS (
    SELECT 1 FROM financial_payment_links l
    WHERE l.tenant_id = p.tenant_id AND l.module = 'COTAS' AND l.cpf = p.cpf
  )
  OR EXISTS (
    SELECT 1 FROM financial_transactions t
    WHERE t.tenant_id = p.tenant_id AND t.payer_profile_id = p.id
      AND ${COTAS_TX_FILTER}
  )
)`;

/** Escapa % e _ para uso em ILIKE com padrão controlado pelo servidor. */
function ilikePattern(term: string): string {
  const trimmed = term.trim();
  if (!trimmed) {
    return '';
  }
  return `%${trimmed.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
}

function buildSearchFilter(q: string | undefined): Prisma.Sql {
  const pattern = q?.trim() ? ilikePattern(q) : '';
  if (!pattern) {
    return Prisma.empty;
  }
  return Prisma.sql`AND (p.name ILIKE ${pattern} ESCAPE '\\' OR p.email ILIKE ${pattern} ESCAPE '\\')`;
}

const moneyFmt = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function planLabel(
  name: string,
  amountCents: number,
  currency: string,
): string {
  if (amountCents <= 0) {
    // Plano padrão criado sob demanda (sem valor): só o nome.
    return name;
  }
  const cur = currency === 'BRL' ? 'BRL' : currency;
  const amount =
    cur === 'BRL'
      ? moneyFmt.format(amountCents / 100)
      : `${(amountCents / 100).toFixed(2)} ${cur}`;
  return `${name} — ${amount}`;
}

@Injectable()
export class CotasOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  private resolveQuotaStatus(lastConfirmedAt: Date | null): QuotaStatus {
    if (!lastConfirmedAt) {
      return 'PENDING';
    }
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - COTAS_PAID_WINDOW_DAYS);
    return lastConfirmedAt >= cutoff ? 'PAID' : 'OVERDUE';
  }

  async listForTenant(
    tenantId: string,
    page: number,
    limit: number,
    status?: QuotaStatus,
    q?: string,
  ) {
    const skip = (page - 1) * limit;
    const statusFilter = buildStatusFilter(status);
    const searchFilter = buildSearchFilter(q);

    // Último pagamento confirmado das cotas por pagador (data do pagamento).
    const lastCotasPayment = Prisma.sql`
      SELECT t.payer_profile_id, MAX(${TX_PAID_AT}) AS last_at
      FROM financial_transactions t
      WHERE t.tenant_id = ${tenantId}::uuid
        AND t.status = 'CONFIRMED'
        AND t.payer_profile_id IS NOT NULL
        AND ${COTAS_TX_FILTER}
      GROUP BY t.payer_profile_id`;

    const idRows = await this.prisma.$queryRaw<
      { id: string; last_at: Date | null }[]
    >`
      SELECT p.id, lc.last_at
      FROM financial_payer_profiles p
      LEFT JOIN (${lastCotasPayment}) lc ON lc.payer_profile_id = p.id
      WHERE p.tenant_id = ${tenantId}::uuid
      ${COTAS_PAYER_FILTER}
      ${searchFilter}
      ${statusFilter}
      ORDER BY p.name ASC
      LIMIT ${limit}
      OFFSET ${skip}
    `;

    const countRows = await this.prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(*)::bigint AS c
      FROM financial_payer_profiles p
      LEFT JOIN (${lastCotasPayment}) lc ON lc.payer_profile_id = p.id
      WHERE p.tenant_id = ${tenantId}::uuid
      ${COTAS_PAYER_FILTER}
      ${searchFilter}
      ${statusFilter}
    `;

    const total = Number(countRows[0]?.c ?? 0n);
    const ids = idRows.map((r) => r.id);

    if (ids.length === 0) {
      return { items: [], page, limit, total };
    }

    const payers = await this.prisma.financialPayerProfile.findMany({
      where: { id: { in: ids } },
    });
    const orderMap = new Map(ids.map((id, i) => [id, i]));
    payers.sort((a, b) => orderMap.get(a.id)! - orderMap.get(b.id)!);

    const lastPaidMap = new Map(idRows.map((r) => [r.id, r.last_at]));

    const subs = await this.prisma.financialSubscription.findMany({
      where: { tenantId, payerProfileId: { in: ids } },
      include: { plan: true },
      orderBy: { createdAt: 'desc' },
    });
    const subByPayer = new Map<string, (typeof subs)[0]>();
    for (const s of subs) {
      if (s.payerProfileId && !subByPayer.has(s.payerProfileId)) {
        subByPayer.set(s.payerProfileId, s);
      }
    }

    // Transação do último pagamento das cotas (rótulo do plano).
    const lastTxRows = await this.prisma.$queryRaw<
      {
        payer_profile_id: string;
        raw_payload_ref: unknown;
        amount_cents: number;
      }[]
    >`
      SELECT DISTINCT ON (t.payer_profile_id)
        t.payer_profile_id, t.raw_payload_ref, t.amount_cents
      FROM financial_transactions t
      WHERE t.tenant_id = ${tenantId}::uuid
        AND t.status = 'CONFIRMED'
        AND t.payer_profile_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        AND ${COTAS_TX_FILTER}
      ORDER BY t.payer_profile_id, ${TX_PAID_AT} DESC, t.created_at DESC
    `;
    const lastTxByPayer = new Map<
      string,
      { rawPayloadRef: unknown; amountCents: number }
    >();
    for (const row of lastTxRows) {
      lastTxByPayer.set(row.payer_profile_id, {
        rawPayloadRef: row.raw_payload_ref,
        amountCents: Number(row.amount_cents),
      });
    }

    const items = payers.map((p) => {
      const lastAt = lastPaidMap.get(p.id) ?? null;
      const quotaStatus = this.resolveQuotaStatus(lastAt);
      const sub = subByPayer.get(p.id);
      const lt = lastTxByPayer.get(p.id);
      const fromPayload =
        lt &&
        planLabelFromRawPayloadRef(lt.rawPayloadRef, lt.amountCents);
      let planLabelStr = '—';
      if (fromPayload) {
        planLabelStr = fromPayload;
      } else if (sub?.plan) {
        planLabelStr = planLabel(
          sub.plan.name,
          sub.plan.amountCents,
          sub.plan.currency,
        );
      }
      return {
        payerProfileId: p.id,
        name: p.name,
        cpfMasked: maskCpfDigits(p.cpf),
        planLabel: planLabelStr,
        quotaStatus,
        lastPaymentAt: lastAt?.toISOString() ?? null,
      };
    });

    return { items, page, limit, total };
  }

  /**
   * Histórico de `financial_transactions` do pagador (webhooks Asaas),
   * com resumo para acompanhamento de mensalidades / parcelas conhecidas.
   */
  async getPayerPaymentHistory(tenantId: string, payerProfileId: string) {
    const payer = await this.prisma.financialPayerProfile.findFirst({
      where: { id: payerProfileId, tenantId },
      select: { id: true, name: true, cpf: true },
    });
    if (!payer) {
      throw new NotFoundException('Pagador não encontrado');
    }

    const txs = await this.prisma.financialTransaction.findMany({
      where: { tenantId, payerProfileId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        amountCents: true,
        status: true,
        billingType: true,
        asaasPaymentId: true,
        rawPayloadRef: true,
      },
    });

    let inferredRecurringTotalMonths: number | null = null;
    let maxInstallmentNumberFromWebhooks: number | null = null;

    for (const t of txs) {
      const raw = t.rawPayloadRef;
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const o = raw as Record<string, unknown>;
      const desc = o.paymentDescription;
      if (typeof desc === 'string') {
        const inf = inferSubscriptionMonthsFromDescription(desc);
        if (inf != null) {
          inferredRecurringTotalMonths =
            inferredRecurringTotalMonths == null
              ? inf
              : Math.max(inferredRecurringTotalMonths, inf);
        }
      }
      const inst = o.installmentNumber;
      if (typeof inst === 'number' && Number.isFinite(inst)) {
        maxInstallmentNumberFromWebhooks =
          maxInstallmentNumberFromWebhooks == null
            ? inst
            : Math.max(maxInstallmentNumberFromWebhooks, inst);
      }
    }

    const items = txs.map((t) => {
      let paymentDescription: string | null = null;
      let installmentNumber: number | null = null;
      const raw = t.rawPayloadRef;
      if (raw && typeof raw === 'object') {
        const o = raw as Record<string, unknown>;
        if (typeof o.paymentDescription === 'string') {
          paymentDescription = o.paymentDescription.trim().slice(0, 500);
        }
        if (typeof o.installmentNumber === 'number') {
          installmentNumber = o.installmentNumber;
        }
      }
      return {
        id: t.id,
        createdAt: t.createdAt.toISOString(),
        amountCents: t.amountCents,
        status: t.status,
        billingType: t.billingType,
        asaasPaymentId: t.asaasPaymentId,
        paymentDescription,
        installmentNumber,
      };
    });

    const confirmedPaymentCount = txs.filter((t) => t.status === 'CONFIRMED')
      .length;

    return {
      payerProfileId: payer.id,
      name: payer.name,
      cpfMasked: maskCpfDigits(payer.cpf),
      summary: {
        confirmedPaymentCount,
        totalRecords: txs.length,
        inferredRecurringTotalMonths,
        maxInstallmentNumberFromWebhooks,
      },
      items,
    };
  }
}
