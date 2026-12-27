/** Webhook do Asaas para a contribuição das fotos, do aviso ao pacote liberado e ao livro-caixa. Banco real. */
import assert from 'node:assert/strict';
import { dbTest, offerChurch, offerWorld, readyIdentity } from '../media/photos/offer/testing';
import { newLedger } from '../../testing/gestao-fixtures';
import { AsaasWebhookService } from './asaas-webhook.service';

const setup = async () => {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const t = ch.tenantId;
  const ledger = await newLedger(w.c, ch);
  const category = await w.prisma.ledgerCategory.create({
    data: { tenantId: t, name: 'Fotos do culto', kind: 'INCOME', parentId: null, code: '9.99' },
  });
  const accounts = { gatewayAccountId: ledger.gateway, mediaPhotosCategoryId: category.id };
  await w.prisma.ledgerSettings.upsert({ where: { tenantId: t }, create: { tenantId: t, ...accounts }, update: accounts });
  const { id: albumId } = await ch.album();
  const memberId = await ch.person({ cpf: '52998224725' });
  await ch.link(albumId, await ch.photo(albumId), memberId);
  await w.packages.syncAlbum(t, albumId);
  const { orderId } = await w.orders.create(await readyIdentity(w, t, memberId), albumId, { amountCents: 2000, idempotencyKey: 'tentativa-0001' });
  const order = () => w.prisma.mediaPhotoOrder.findUniqueOrThrow({ where: { id: orderId } });
  const { asaasPaymentId } = await order();
  const payer = await w.prisma.financialPayerProfile.findFirstOrThrow({ where: { tenantId: t } });
  const asaas = { getCustomer: async () => ({ id: payer.asaasCustomerId, name: payer.name, email: payer.email, cpfCnpj: payer.cpf }) };
  const make = (orders: unknown = w.orders) =>
    new AsaasWebhookService(
      w.prisma, w.credentials as never, asaas as never,
      { applyFromPaymentLink: async () => ({ applied: false }) } as never,
      { afterTransactionsConfirmed: async () => undefined } as never,
      undefined, orders as never,
    );
  let n = 0;
  const event = (name: string, over: Record<string, unknown> = {}, at = `2026-12-20 1${n}:00:00`) => ({
    id: `evt_${t}_${(n += 1)}`,
    event: name,
    dateCreated: at,
    payment: {
      id: asaasPaymentId, customer: payer.asaasCustomerId, value: 20, netValue: 19.01, billingType: 'PIX', status: name.replace('PAYMENT_', ''),
      description: 'Fotos · Culto de domingo', externalReference: `cm|media-photo|v1|${ch.slug}|${orderId}`, paymentDate: '2026-12-20', ...over,
    },
  });
  const send = async (body: unknown, svc = make()) => {
    const tenant = await w.prisma.tenant.findUniqueOrThrow({ where: { id: t } });
    const out = await svc.processRawBody(body, undefined, tenant);
    await w.c.bridge.syncPayment(t, asaasPaymentId!);
    return out;
  };
  const pkg = () => w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { tenantId: t }, include: { items: true } });
  const entries = () => w.prisma.ledgerEntry.findMany({ where: { tenantId: t, sourceRef: asaasPaymentId, kind: 'INCOME' }, include: { splits: true } });
  return { w, t, order, categoryId: category.id, event, send, make, pkg, entries };
};

dbTest('RECEIVED, CONFIRMED e o reenvio do mesmo aviso: um pacote liberado, uma transação, uma receita', async () => {
  const s = await setup();
  const received = s.event('PAYMENT_RECEIVED');
  await s.send(received);
  await s.send(received);
  await s.send(s.event('PAYMENT_CONFIRMED'));
  assert.deepEqual([(await s.order()).status, (await s.pkg()).status, (await s.pkg()).items.length], ['CONFIRMED', 'RELEASED', 1]);
  assert.equal(await s.w.prisma.financialTransaction.count({ where: { tenantId: s.t } }), 1);
  const rows = await s.entries();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].amountCents, rows[0].categoryId, rows[0].status], [2000, s.categoryId, 'PAID']);
});

dbTest('estorno depois da liberação: só a transação e o livro-caixa mudam, o pacote continua liberado', async () => {
  const s = await setup();
  await s.send(s.event('PAYMENT_RECEIVED'));
  await s.send(s.event('PAYMENT_REFUNDED'));
  assert.equal((await s.w.prisma.financialTransaction.findFirstOrThrow({ where: { tenantId: s.t } })).status, 'REFUNDED');
  assert.deepEqual([(await s.order()).status, (await s.pkg()).status], ['CONFIRMED', 'RELEASED']);
  assert.ok(!(await s.entries()).some((e) => e.status === 'PAID'), 'a receita estornada não conta mais');
});

dbTest('confirmação que chega depois do estorno não libera', async () => {
  const s = await setup();
  await s.send(s.event('PAYMENT_REFUNDED', {}, '2026-12-20 15:00:00'));
  await s.send(s.event('PAYMENT_RECEIVED', {}, '2026-12-20 10:00:00'));
  assert.deepEqual([(await s.order()).status, (await s.pkg()).status], ['PENDING', 'OFFERED']);
});

dbTest('PAYMENT_CREATED ou pagamento sem a transação local não criam uma segunda linha', async () => {
  const s = await setup();
  await s.w.prisma.financialTransaction.deleteMany({ where: { tenantId: s.t } });
  await s.send(s.event('PAYMENT_CREATED'));
  await s.send(s.event('PAYMENT_RECEIVED'));
  assert.equal(await s.w.prisma.financialTransaction.count({ where: { tenantId: s.t } }), 0);
});

dbTest('falha na liberação: o webhook responde normalmente, a transação fica confirmada e a rotina libera', async () => {
  const s = await setup();
  const release = s.w.packages.release.bind(s.w.packages);
  s.w.packages.release = async () => {
    throw new Error('banco fora do ar');
  };
  assert.deepEqual(await s.send(s.event('PAYMENT_RECEIVED')), { ok: true, duplicate: false });
  assert.equal((await s.pkg()).status, 'OFFERED');
  s.w.packages.release = release;
  await s.w.orders.expireAndRepair();
  assert.equal((await s.pkg()).status, 'RELEASED');
});
