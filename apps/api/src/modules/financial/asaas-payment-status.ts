/**
 * Transições de `financial_transactions.status` pelos eventos de cobrança do
 * Asaas que não são pagamento (atraso, remoção, estorno, chargeback…).
 * Nomes dos eventos: https://docs.asaas.com/docs/webhook-para-cobrancas
 *
 * O Asaas entrega "at least once" e, no envio não sequencial, fora de ordem.
 * Por isso cada transição confere o status atual e a data do evento
 * (`asaasStatusEventAt` em `raw_payload_ref`): evento mais antigo que o último
 * aplicado não muda o status.
 */

/** Eventos de cobrança tratados por `nextPaymentStatus`. */
export const PAYMENT_STATUS_EVENTS = new Set([
  'PAYMENT_OVERDUE',
  'PAYMENT_DELETED',
  'PAYMENT_RESTORED',
  'PAYMENT_REFUNDED',
  'PAYMENT_PARTIALLY_REFUNDED',
  'PAYMENT_REFUND_IN_PROGRESS',
  'PAYMENT_REFUND_DENIED',
  'PAYMENT_RECEIVED_IN_CASH_UNDONE',
  'PAYMENT_CHARGEBACK_REQUESTED',
  'PAYMENT_CHARGEBACK_DISPUTE',
  'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
]);

/** Status de quem já pagou (inclui o que vem depois do pagamento). */
export const PAID_OR_AFTER_STATUSES = [
  'CONFIRMED',
  'REFUND_IN_PROGRESS',
  'REFUNDED',
  'CHARGEBACK_REQUESTED',
  'CHARGEBACK_DISPUTE',
  'AWAITING_CHARGEBACK_REVERSAL',
];
const PAID_OR_AFTER = new Set(PAID_OR_AFTER_STATUSES);

/** Status de cobrança em aberto vindo no payload (`payment.status`). */
function openStatusFromPayload(payloadStatus: string | undefined): string {
  return payloadStatus === 'OVERDUE' ? 'OVERDUE' : 'PENDING';
}

/**
 * Próximo status da transação para um evento de cobrança, ou `null` quando o
 * evento não muda o status (já aplicado, ou não faz sentido no status atual).
 */
export function nextPaymentStatus(
  eventType: string,
  payloadStatus: string | undefined,
  current: string,
): string | null {
  let next: string | null;
  switch (eventType) {
    case 'PAYMENT_OVERDUE':
      // Só cobrança em aberto vence; um OVERDUE atrasado não desfaz pagamento.
      next = current === 'PENDING' ? 'OVERDUE' : null;
      break;
    case 'PAYMENT_DELETED':
      // O Asaas só remove cobrança não paga.
      next = PAID_OR_AFTER.has(current) ? null : 'DELETED';
      break;
    case 'PAYMENT_RESTORED':
      next = current === 'DELETED' ? openStatusFromPayload(payloadStatus) : null;
      break;
    case 'PAYMENT_REFUNDED':
      next = 'REFUNDED';
      break;
    case 'PAYMENT_REFUND_IN_PROGRESS':
      next = current === 'REFUNDED' ? null : 'REFUND_IN_PROGRESS';
      break;
    case 'PAYMENT_REFUND_DENIED':
      // Estorno negado: o dinheiro continua recebido.
      next = current === 'REFUND_IN_PROGRESS' ? 'CONFIRMED' : null;
      break;
    case 'PAYMENT_RECEIVED_IN_CASH_UNDONE':
      next = current === 'CONFIRMED' ? openStatusFromPayload(payloadStatus) : null;
      break;
    case 'PAYMENT_CHARGEBACK_REQUESTED':
    case 'PAYMENT_CHARGEBACK_DISPUTE':
    case 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL':
      next = current === 'REFUNDED' ? null : eventType.slice('PAYMENT_'.length);
      break;
    // Estorno parcial: a cobrança continua paga; só os metadados mudam.
    case 'PAYMENT_PARTIALLY_REFUNDED':
    default:
      next = null;
  }
  return next === current ? null : next;
}

const EVENT_AT_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * Data do evento (`dateCreated` no topo do webhook, `"AAAA-MM-DD HH:mm:ss"`),
 * normalizada para comparação de texto. `null` quando ausente ou inválida.
 */
export function webhookEventAt(dateCreated: unknown): string | null {
  if (typeof dateCreated !== 'string') {
    return null;
  }
  const normalized = dateCreated.trim().replace('T', ' ').slice(0, 19);
  return EVENT_AT_RE.test(normalized) ? normalized : null;
}

/** `true` quando o evento é anterior ao último evento que mudou o status. */
export function isOlderThanAppliedStatusEvent(
  rawPayloadRef: unknown,
  eventAt: string | null,
): boolean {
  if (!eventAt || !rawPayloadRef || typeof rawPayloadRef !== 'object') {
    return false;
  }
  const applied = (rawPayloadRef as Record<string, unknown>).asaasStatusEventAt;
  return typeof applied === 'string' && eventAt < applied;
}

/** Marca em `raw_payload_ref` o evento que mudou o status. */
export function statusEventPatch(
  eventType: string,
  eventAt: string | null,
): Record<string, unknown> {
  return {
    asaasStatusEvent: eventType,
    ...(eventAt ? { asaasStatusEventAt: eventAt } : {}),
  };
}
