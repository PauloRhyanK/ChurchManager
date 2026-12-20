import type { Prisma } from '@prisma/client';

/**
 * Ciclo de vida de `financial_subscriptions` (status é texto livre):
 * ACTIVE, INACTIVE, EXPIRED (os do Asaas) e DELETED (assinatura removida).
 * `currentPeriodEnd` guarda o fim da assinatura (`endDate` do Asaas, último dia
 * de vencimento das cobranças), às 23:59:59 de Brasília.
 */
const ASAAS_SUBSCRIPTION_STATUSES = new Set(['ACTIVE', 'INACTIVE', 'EXPIRED']);

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `AAAA-MM-DD` válido, ou `null`. */
export function validYmd(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const ymd = value.trim().slice(0, 10);
  if (!YMD_RE.test(ymd)) {
    return null;
  }
  const d = new Date(`${ymd}T12:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(ymd)
    ? ymd
    : null;
}

/** Fim do dia `AAAA-MM-DD` em Brasília (UTC-3, sem horário de verão). */
export function subscriptionEndOfDay(ymd: string): Date {
  return new Date(`${ymd}T23:59:59.999-03:00`);
}

/**
 * Status local a partir de um evento ou consulta de assinatura do Asaas.
 * `undefined` quando o evento não informa status (mantém o atual).
 */
export function subscriptionStatusFromAsaas(
  eventType: string | null,
  subscription: { status?: string; deleted?: boolean } | undefined,
): string | undefined {
  if (eventType === 'SUBSCRIPTION_DELETED' || subscription?.deleted === true) {
    return 'DELETED';
  }
  if (eventType === 'SUBSCRIPTION_INACTIVATED') {
    return 'INACTIVE';
  }
  const status = subscription?.status?.trim().toUpperCase();
  if (status && ASAAS_SUBSCRIPTION_STATUSES.has(status)) {
    return status;
  }
  return eventType === 'SUBSCRIPTION_CREATED' ? 'ACTIVE' : undefined;
}

/** Assinatura em vigor: `ACTIVE` e com fim desconhecido ou ainda não alcançado. */
export function ongoingSubscriptionWhere(
  now: Date,
): Prisma.FinancialSubscriptionWhereInput {
  return {
    status: 'ACTIVE',
    OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
  };
}

/** Status para exibição: `ACTIVE` com fim já passado aparece como `EXPIRED`. */
export function effectiveSubscriptionStatus(
  status: string,
  currentPeriodEnd: Date | null,
  now: Date = new Date(),
): string {
  if (status === 'ACTIVE' && currentPeriodEnd && currentPeriodEnd <= now) {
    return 'EXPIRED';
  }
  return status;
}
