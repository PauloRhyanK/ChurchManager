import assert from 'node:assert/strict';
import test from 'node:test';
import { AsaasWebhookService } from './asaas-webhook.service';
import { PayerProfilesService } from './payer-profiles.service';

const CPF = '52998224725';
const TENANT = '00000000-0000-4000-8000-000000000111';

/** `paid`: o CPF tem pagamento feito, então o UPDATE condicional não acha linha. */
function harness(paid: boolean) {
  const profile = { id: 'p1', tenantId: TENANT, cpf: CPF, name: 'Dona', email: 'dona@exemplo.com', phone: null as string | null, asaasCustomerId: 'cus_dona' };
  const calls = { upserts: [] as any[], conditional: [] as any[], expired: 0 };
  const db = {
    financialPayerProfile: {
      upsert: async (a: unknown) => { calls.upserts.push(a); return { ...profile }; },
      findFirst: async (a: { where: { asaasCustomerId?: string } }) =>
        a.where.asaasCustomerId && a.where.asaasCustomerId !== profile.asaasCustomerId ? null : { ...profile },
      update: async (a: { data: object }) => Object.assign(profile, a.data),
      updateMany: async (a: { data: object }) => {
        calls.conditional.push(a);
        if (paid) return { count: 0 };
        Object.assign(profile, a.data);
        return { count: 1 };
      },
    },
    financialContributorAccessToken: { updateMany: async () => { calls.expired++; return { count: 0 }; } },
  };
  return { db, profile, calls };
}

const OTHER = { cpf: CPF, name: 'Outro', email: 'Outro@Exemplo.com' };
const customer = (email: string) => ({ id: 'x', name: 'Nome', email, cpfCnpj: CPF });

function webhook(db: unknown, customerId: string, email: string) {
  const svc = new AsaasWebhookService({} as never, {} as never, {} as never, {} as never, {} as never);
  return (svc as any).upsertPayerFromAsaasCustomer(db, TENANT, customerId, customer(email), 'pay_1');
}

test('rota pública: CPF com pagamento feito mantém nome e e-mail', async () => {
  const { db, profile, calls } = harness(true);
  const out = await new PayerProfilesService(db as never).upsertForTenant(TENANT, OTHER as never);
  assert.equal(out.email, 'dona@exemplo.com');
  assert.equal(profile.email, 'dona@exemplo.com');
  assert.deepEqual(calls.upserts[0].update, {});
  assert.ok(calls.conditional[0].where.transactions.none.status.in.includes('CONFIRMED'));
  assert.equal(calls.expired, 0);
});

test('rota pública: sem pagamento feito atualiza e invalida link enviado ao e-mail anterior', async () => {
  const { db, profile, calls } = harness(false);
  const out = await new PayerProfilesService(db as never).upsertForTenant(TENANT, OTHER as never);
  assert.equal(out.email, 'outro@exemplo.com');
  assert.equal(profile.email, 'outro@exemplo.com');
  assert.equal(calls.expired, 1);
});

test('webhook: outro cliente Asaas com o mesmo CPF não troca o contato de quem já pagou', async () => {
  const { db, profile } = harness(true);
  assert.deepEqual(await webhook(db, 'cus_outro', 'outro@exemplo.com'), { id: 'p1' });
  assert.equal(profile.email, 'dona@exemplo.com');
  assert.equal(profile.asaasCustomerId, 'cus_dona');
});

test('webhook: primeiro pagamento assume o contato e o cliente de quem pagou', async () => {
  const { db, profile, calls } = harness(false);
  await webhook(db, 'cus_outro', 'outro@exemplo.com');
  assert.equal(profile.email, 'outro@exemplo.com');
  assert.equal(profile.asaasCustomerId, 'cus_outro');
  assert.deepEqual(calls.conditional[0].where.transactions.none.OR[1], { asaasPaymentId: { not: 'pay_1' } });
});

test('webhook: o mesmo cliente Asaas pode atualizar o próprio contato', async () => {
  const { db, profile, calls } = harness(true);
  await webhook(db, 'cus_dona', 'nova@exemplo.com');
  assert.equal(profile.email, 'nova@exemplo.com');
  assert.equal(calls.expired, 1);
});
