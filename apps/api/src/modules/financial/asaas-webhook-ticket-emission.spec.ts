import assert from 'node:assert/strict';
import test from 'node:test';
import type { Tenant } from '@prisma/client';
import { AsaasWebhookService } from './asaas-webhook.service';
import { EventOrdersService } from '../events/event-orders.service';

const TENANT = { id: 'tenant-1', slug: 't', asaasApiKey: 'enc' } as Tenant;

const BODY = {
  id: 'evt-1',
  event: 'PAYMENT_CONFIRMED',
  payment: { id: 'pay-1', customer: 'cus_1' },
};

/**
 * Webhook e emissão reais sobre um banco em memória: um pedido pendente de dois
 * ingressos com uma transação PENDING.
 */
function setup(opts: { emissionFailures?: number; emailFails?: boolean } = {}) {
  let failures = opts.emissionFailures ?? 0;
  const state = {
    orderStatus: 'PENDING',
    txStatus: 'PENDING',
    tickets: 0,
    emails: 0,
  };
  const webhookKeys = new Set<string>();

  const db = {
    financialWebhookEvent: {
      findUnique: async ({ where }: any) =>
        webhookKeys.has(where.idempotencyKey) ? { id: 'row' } : null,
      create: async ({ data }: any) => {
        webhookKeys.add(data.idempotencyKey);
      },
    },
    financialTransaction: {
      findMany: async ({ where }: any) =>
        where.status && where.status !== state.txStatus
          ? []
          : [{ id: 'tx-1', eventOrderId: 'order-1', rawPayloadRef: null }],
      update: async ({ data }: any) => {
        state.txStatus = data.status;
      },
    },
    eventOrder: {
      findUnique: async () => ({
        id: 'order-1',
        tenantId: TENANT.id,
        status: state.orderStatus,
        payer: { name: 'Ana' },
        lines: [{ ticketTypeId: 'type-1', quantity: 2, holderNames: [] }],
      }),
      update: async ({ data }: any) => {
        state.orderStatus = data.status;
      },
      // Como no Postgres: o UPDATE condicional testa e grava de uma só vez.
      updateMany: async ({ where, data }: any) => {
        if (state.orderStatus === where.status.not) return { count: 0 };
        state.orderStatus = data.status;
        return { count: 1 };
      },
    },
    eventTicket: {
      createMany: async ({ data }: any) => {
        if (failures > 0) {
          failures--;
          throw new Error('P2028');
        }
        state.tickets += data.length;
      },
    },
  };

  // Desfaz o status do pedido se a transação falhar.
  const prisma = {
    ...db,
    $transaction: async (fn: (tx: typeof db) => Promise<unknown>) => {
      const before = state.orderStatus;
      try {
        return await fn(db);
      } catch (e) {
        state.orderStatus = before;
        throw e;
      }
    },
  };

  const delivery = {
    sendTicketsForOrder: async () => {
      state.emails++;
      if (opts.emailFails) throw new Error('SMTP fora do ar');
    },
  };

  const orders = new EventOrdersService(
    prisma as never,
    {} as never,
    delivery as never,
  );
  const webhook = new AsaasWebhookService(
    prisma as never,
    { getDecryptedApiKey: () => 'key' } as never,
    // Sem CPF: o perfil do pagador é omitido.
    { getCustomer: async () => ({ id: 'cus_1' }) } as never,
    {} as never,
    orders,
  );
  const deliver = () => webhook.processRawBody(BODY, undefined, TENANT);

  return { state, orders, deliver };
}

test('falha na emissão faz o webhook responder erro e o reenvio emite', async () => {
  const { state, deliver } = setup({ emissionFailures: 1 });

  await assert.rejects(deliver, /P2028/);
  assert.equal(state.tickets, 0);

  assert.deepEqual(await deliver(), { ok: true, duplicate: true });
  assert.equal(state.orderStatus, 'CONFIRMED');
  assert.equal(state.tickets, 2);
  assert.equal(state.emails, 1);
});

test('reenvio depois de emitido não duplica bilhete nem e-mail', async () => {
  const { state, deliver } = setup();

  await deliver();
  await deliver();

  assert.equal(state.tickets, 2);
  assert.equal(state.emails, 1);
});

test('duas entregas simultâneas emitem uma vez só', async () => {
  const { state, deliver } = setup();

  await Promise.all([deliver(), deliver()]);

  assert.equal(state.tickets, 2);
  assert.equal(state.emails, 1);
});

test('falha de e-mail depois da emissão não faz o webhook responder erro', async () => {
  const { state, deliver } = setup({ emailFails: true });

  assert.deepEqual(await deliver(), { ok: true, duplicate: false });
  assert.equal(state.tickets, 2);
});

test('falha num pedido não impede a emissão dos outros', async () => {
  const emitted: string[] = [];
  const orders = new EventOrdersService(
    { $transaction: async (fn: any) => fn({}) } as never,
    {} as never,
    { sendTicketsForOrder: async () => {} } as never,
  );
  orders.fulfillConfirmedOrder = async (orderId: string) => {
    if (orderId === 'a') throw new Error('P2028');
    emitted.push(orderId);
    return true;
  };

  await assert.rejects(
    () => orders.afterTransactionsConfirmed(TENANT.id, ['a', 'b']),
    /P2028/,
  );
  assert.deepEqual(emitted, ['b']);
});
