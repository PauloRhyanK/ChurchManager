import assert from 'node:assert/strict';
import test from 'node:test';
import { UnauthorizedException } from '@nestjs/common';
import type { Tenant } from '@prisma/client';
import { AsaasWebhookService } from './asaas-webhook.service';
import { nextPaymentStatus } from './asaas-payment-status';

const TENANT_ID = '00000000-0000-4000-8000-000000000099';

function tenant(): Tenant {
  return {
    id: TENANT_ID,
    name: 'T',
    slug: 't',
    asaasApiKey: 'enc',
    asaasWebhookToken: 'encw',
    paymentSuccessRedirectUrl: null,
    paymentSuccessRedirectEnabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

type Update = { where: { id: string }; data: Record<string, unknown> };

/** Prisma falso: `$transaction` roda o callback com o mesmo objeto. */
function fakePrisma(over: Record<string, unknown> = {}) {
  const updates: Update[] = [];
  const db: Record<string, unknown> = {
    financialWebhookEvent: {
      findUnique: async () => null,
      create: async () => ({}),
    },
    financialTransaction: {
      findMany: async () => [],
      update: async (args: Update) => {
        updates.push(args);
        return {};
      },
    },
    ...over,
  };
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db, updates };
}

function service(
  prisma: unknown,
  opts: { getCustomer?: () => Promise<unknown>; credentials?: unknown } = {},
) {
  let getCustomerCalls = 0;
  let ticketCalls = 0;
  const svc = new AsaasWebhookService(
    prisma as never,
    (opts.credentials ?? { getDecryptedApiKey: () => 'key' }) as never,
    {
      getCustomer: async () => {
        getCustomerCalls++;
        return opts.getCustomer ? opts.getCustomer() : { id: 'cus_1' };
      },
    } as never,
    { applyFromPaymentLink: async () => ({ applied: false }) } as never,
    {
      afterTransactionsConfirmed: async () => {
        ticketCalls++;
      },
    } as never,
  );
  return {
    svc,
    getCustomerCalls: () => getCustomerCalls,
    ticketCalls: () => ticketCalls,
  };
}

test('verifyToken: compara o token sem atalho e recusa ausente ou diferente', () => {
  const { svc } = service(
    {},
    { credentials: { getDecryptedWebhookToken: () => 'segredo-certo' } },
  );
  assert.doesNotThrow(() => svc.verifyToken('segredo-certo', 'enc'));
  assert.throws(() => svc.verifyToken('segredo-errado', 'enc'), UnauthorizedException);
  assert.throws(() => svc.verifyToken('s', 'enc'), UnauthorizedException);
  assert.throws(() => svc.verifyToken(undefined, 'enc'), UnauthorizedException);
  assert.throws(() => svc.verifyToken('segredo-certo', null), UnauthorizedException);
});

test('nextPaymentStatus: transições de falha e guardas', () => {
  assert.equal(nextPaymentStatus('PAYMENT_OVERDUE', 'OVERDUE', 'PENDING'), 'OVERDUE');
  assert.equal(nextPaymentStatus('PAYMENT_OVERDUE', 'OVERDUE', 'CONFIRMED'), null);
  assert.equal(nextPaymentStatus('PAYMENT_DELETED', undefined, 'OVERDUE'), 'DELETED');
  assert.equal(nextPaymentStatus('PAYMENT_DELETED', undefined, 'CONFIRMED'), null);
  assert.equal(nextPaymentStatus('PAYMENT_RESTORED', 'OVERDUE', 'DELETED'), 'OVERDUE');
  assert.equal(nextPaymentStatus('PAYMENT_RESTORED', undefined, 'DELETED'), 'PENDING');
  assert.equal(nextPaymentStatus('PAYMENT_REFUNDED', 'REFUNDED', 'CONFIRMED'), 'REFUNDED');
  assert.equal(nextPaymentStatus('PAYMENT_REFUND_DENIED', 'RECEIVED', 'REFUND_IN_PROGRESS'), 'CONFIRMED');
  assert.equal(nextPaymentStatus('PAYMENT_CHARGEBACK_REQUESTED', undefined, 'CONFIRMED'), 'CHARGEBACK_REQUESTED');
  assert.equal(nextPaymentStatus('PAYMENT_CHARGEBACK_DISPUTE', undefined, 'REFUNDED'), null);
  assert.equal(nextPaymentStatus('PAYMENT_PARTIALLY_REFUNDED', 'RECEIVED', 'CONFIRMED'), null);
  assert.equal(nextPaymentStatus('PAYMENT_RECEIVED_IN_CASH_UNDONE', 'PENDING', 'CONFIRMED'), 'PENDING');
});

test('PAYMENT_OVERDUE: transação pendente fica OVERDUE, sem GET no Asaas', async () => {
  const { db, updates } = fakePrisma();
  (db.financialTransaction as Record<string, unknown>).findMany = async () => [
    { id: 'tx-1', status: 'PENDING', rawPayloadRef: null, eventOrderId: null },
  ];
  const { svc, getCustomerCalls } = service(db);
  const out = await svc.processRawBody(
    {
      id: 'evt_1',
      event: 'PAYMENT_OVERDUE',
      dateCreated: '2026-12-05 08:00:00',
      payment: { id: 'pay_1', status: 'OVERDUE', customer: 'cus_1' },
    },
    undefined,
    tenant(),
  );
  assert.equal(out.duplicate, false);
  assert.equal(getCustomerCalls(), 0);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].data.status, 'OVERDUE');
  assert.deepEqual(updates[0].data.rawPayloadRef, {
    asaasStatusEvent: 'PAYMENT_OVERDUE',
    asaasStatusEventAt: '2026-12-05 08:00:00',
  });
});

test('PAYMENT_REFUNDED em pedido de evento: só a transação muda', async () => {
  const { db, updates } = fakePrisma({
    eventOrder: {
      update: async () => {
        throw new Error('não deveria mexer no pedido');
      },
    },
  });
  (db.financialTransaction as Record<string, unknown>).findMany = async () => [
    { id: 'tx-1', status: 'CONFIRMED', rawPayloadRef: {}, eventOrderId: 'order-1' },
  ];
  const { svc, ticketCalls } = service(db);
  await svc.processRawBody(
    {
      id: 'evt_2',
      event: 'PAYMENT_REFUNDED',
      dateCreated: '2026-12-06 08:00:00',
      payment: { id: 'pay_1', status: 'REFUNDED' },
    },
    undefined,
    tenant(),
  );
  assert.equal(updates[0].data.status, 'REFUNDED');
  assert.equal(ticketCalls(), 0);
});

test('PAYMENT_CONFIRMED anterior ao chargeback aplicado: status não volta a CONFIRMED', async () => {
  const { db, updates } = fakePrisma();
  (db.financialTransaction as Record<string, unknown>).findMany = async (args: {
    where: Record<string, unknown>;
  }) =>
    args.where.status === 'CONFIRMED'
      ? []
      : [
          {
            id: 'tx-1',
            status: 'CHARGEBACK_REQUESTED',
            rawPayloadRef: { asaasStatusEventAt: '2026-12-10 10:00:00' },
            eventOrderId: 'order-1',
            payerProfileId: null,
            subscriptionId: null,
          },
        ];
  const { svc, ticketCalls } = service(db);
  await svc.processRawBody(
    {
      id: 'evt_3',
      event: 'PAYMENT_CONFIRMED',
      dateCreated: '2026-12-01 09:00:00',
      payment: { id: 'pay_1', status: 'CONFIRMED', customer: 'cus_1' },
    },
    undefined,
    tenant(),
  );
  assert.equal(updates.length, 1);
  assert.equal('status' in updates[0].data, false);
  assert.equal(ticketCalls(), 0);
});

test('SUBSCRIPTION_DELETED de assinatura conhecida: DELETED sem GET no Asaas', async () => {
  const subUpdates: Update[] = [];
  const { db } = fakePrisma({
    financialSubscription: {
      findUnique: async () => ({ id: 'sub-local', tenantId: TENANT_ID, status: 'ACTIVE' }),
      update: async (args: Update) => {
        subUpdates.push(args);
        return {};
      },
    },
  });
  const { svc, getCustomerCalls } = service(db);
  await svc.processRawBody(
    {
      id: 'evt_4',
      event: 'SUBSCRIPTION_DELETED',
      subscription: { id: 'sub_1', customer: 'cus_1', status: 'ACTIVE', deleted: true },
    },
    undefined,
    tenant(),
  );
  assert.equal(getCustomerCalls(), 0);
  assert.equal(subUpdates[0].data.status, 'DELETED');
});

test('SUBSCRIPTION_UPDATED com endDate grava o fim da assinatura', async () => {
  const subUpdates: Update[] = [];
  const { db } = fakePrisma({
    financialSubscription: {
      findUnique: async () => ({ id: 'sub-local', tenantId: TENANT_ID, status: 'ACTIVE' }),
      update: async (args: Update) => {
        subUpdates.push(args);
        return {};
      },
    },
  });
  const { svc } = service(db);
  await svc.processRawBody(
    {
      id: 'evt_5',
      event: 'SUBSCRIPTION_UPDATED',
      subscription: { id: 'sub_1', customer: 'cus_1', status: 'ACTIVE', endDate: '2027-05-31' },
    },
    undefined,
    tenant(),
  );
  assert.equal(subUpdates[0].data.status, 'ACTIVE');
  assert.equal(
    (subUpdates[0].data.currentPeriodEnd as Date).toISOString(),
    '2027-06-01T02:59:59.999Z',
  );
});

test('assinatura nova sem plano ativo: cria o plano padrão e grava a assinatura', async () => {
  let createdPlan: Record<string, unknown> | undefined;
  let createdSub: Record<string, unknown> | undefined;
  const { db } = fakePrisma({
    financialPlan: {
      findFirst: async () => null,
      create: async (args: { data: Record<string, unknown> }) => {
        createdPlan = args.data;
        return { id: 'plan-default' };
      },
    },
    financialSubscription: {
      findUnique: async () => null,
      upsert: async (args: { create: Record<string, unknown> }) => {
        createdSub = args.create;
        return { id: 'sub-local' };
      },
    },
    $queryRaw: async () => [],
  });
  const { svc, getCustomerCalls } = service(db);
  await svc.processRawBody(
    {
      id: 'evt_6',
      event: 'SUBSCRIPTION_CREATED',
      subscription: { id: 'sub_1', customer: 'cus_1', status: 'ACTIVE' },
    },
    undefined,
    tenant(),
  );
  assert.equal(getCustomerCalls(), 1);
  assert.equal(createdPlan?.name, 'Contribuição mensal');
  assert.equal(createdSub?.planId, 'plan-default');
  assert.equal(createdSub?.status, 'ACTIVE');
});
