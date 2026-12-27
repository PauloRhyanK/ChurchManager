import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dbTest, newChurch, services } from '../../../testing/gestao-db';
import { newLedger } from '../../../testing/gestao-fixtures';

const setup = async () => {
  const c = services();
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  const t = ch.tenantId;
  const u = ch.userId;
  await c.ledgerSettings.put(t, u, { gatewayAccountId: l.gateway });
  /** Pagamento como o webhook deixa: transação local e evento com bruto, líquido e data. */
  const payment = async (cents: number, feeCents: number, paidOn: string, extra: Record<string, unknown> = {}) => {
    const id = `pay_${randomUUID()}`;
    await c.prisma.financialTransaction.create({ data: { tenantId: t, asaasPaymentId: id, type: 'PAYMENT', amountCents: cents, status: 'CONFIRMED', billingType: 'PIX', ...extra } });
    await c.prisma.financialWebhookEvent.create({
      data: { tenantId: t, paymentId: id, idempotencyKey: randomUUID(), eventType: 'PAYMENT_RECEIVED', payload: { payment: { value: cents / 100, netValue: (cents - feeCents) / 100, clientPaymentDate: paidOn, billingType: 'PIX', description: 'Cota Exemplo' } } },
    });
    return id;
  };
  const status = (id: string, s: string) => c.prisma.financialTransaction.updateMany({ where: { tenantId: t, asaasPaymentId: id }, data: { status: s } });
  const live = () => c.prisma.ledgerEntry.findMany({ where: { tenantId: t, status: { not: 'CANCELED' } }, orderBy: { amountCents: 'desc' } });
  return { c, t, u, l, payment, status, live };
};

dbTest('pagamento Asaas entra uma vez, com bruto e taxa, por mais que o webhook se repita', async () => {
  const { c, t, l, payment, live } = await setup();
  const id = await payment(10_000, 199, '2026-11-05');
  assert.equal((await c.bridge.syncPayment(t, id)).outcome, 'created');
  await Promise.all([1, 2, 3].map(() => c.bridge.syncPayment(t, id)));
  await c.bridge.backfill(t, '2026-01-01', '2027-12-31', { id: randomUUID() });
  assert.deepEqual((await live()).map((e) => [e.kind, e.amountCents, e.source]), [['INCOME', 10_000, 'ASAAS'], ['EXPENSE', 199, 'ASAAS']]);
  assert.equal(await l.balance(l.gateway), 9_801);
});

dbTest('estorno com mês aberto cancela receita e taxa; cobrança que volta a confirmada é restaurada', async () => {
  const { c, t, l, payment, status } = await setup();
  const id = await payment(10_000, 199, '2026-11-05');
  await c.bridge.syncPayment(t, id);
  await status(id, 'REFUND_IN_PROGRESS');
  assert.equal((await c.bridge.syncPayment(t, id)).outcome, 'unchanged');
  await status(id, 'REFUNDED');
  assert.equal((await c.bridge.syncPayment(t, id)).outcome, 'canceled');
  await c.bridge.syncPayment(t, id);
  assert.equal(await l.balance(l.gateway), 0);
  await status(id, 'CONFIRMED');
  assert.equal((await c.bridge.syncPayment(t, id)).outcome, 'restored');
  assert.equal(await l.balance(l.gateway), 9_801);
});

dbTest('estorno de mês fechado vira despesa hoje, sem mexer no mês fechado; e um novo estorno também conta', async () => {
  const { c, t, u, l, payment, status } = await setup();
  const id = await payment(10_000, 0, '2026-10-05');
  await c.bridge.syncPayment(t, id);
  await c.closes.close(t, u, { accountId: l.gateway, year: 2026, month: 10 });
  await status(id, 'REFUNDED');
  assert.equal((await c.bridge.syncPayment(t, id)).outcome, 'reversed');
  await c.bridge.syncPayment(t, id);
  assert.equal(await l.balance(l.gateway), 0);
  assert.equal(await c.accounts.balanceOf(t, l.gateway, new Date('2026-10-31')), 10_000);
  // Chargeback revertido (volta a valer) e depois estornado de vez.
  await status(id, 'CONFIRMED');
  await c.bridge.syncPayment(t, id);
  assert.equal(await l.balance(l.gateway), 10_000);
  await status(id, 'REFUNDED');
  await c.bridge.syncPayment(t, id);
  assert.equal(await l.balance(l.gateway), 0);
});

dbTest('cobrança cancelada que volta a valer depois do fechamento do mês entra hoje, com a taxa', async () => {
  const { c, t, u, l, payment, status } = await setup();
  const id = await payment(10_000, 199, '2026-10-05');
  await c.bridge.syncPayment(t, id);
  await status(id, 'REFUNDED');
  await c.bridge.syncPayment(t, id);
  await c.closes.close(t, u, { accountId: l.gateway, year: 2026, month: 10 });
  await status(id, 'CONFIRMED');
  await c.bridge.syncPayment(t, id);
  await c.bridge.syncPayment(t, id);
  assert.equal(await l.balance(l.gateway), 9_801);
  assert.equal(await c.accounts.balanceOf(t, l.gateway, new Date('2026-10-31')), 0);
});

dbTest('conta que não é de recebimento on-line não pode ser escolhida para a ponte', async () => {
  const { c, t, u, l } = await setup();
  await assert.rejects(c.ledgerSettings.put(t, u, { gatewayAccountId: l.bank }), /recebimento/);
});

dbTest('pagamento de mês já fechado entra hoje, com a data real na observação', async () => {
  const { c, t, u, l, payment, live } = await setup();
  await c.closes.close(t, u, { accountId: l.gateway, year: 2026, month: 10 });
  const id = await payment(10_000, 0, '2026-10-05');
  await c.bridge.syncPayment(t, id);
  const [e] = await live();
  assert.match(e.notes ?? '', /05\/10\/2026/);
  assert.equal(await c.accounts.balanceOf(t, l.gateway, new Date('2026-10-31')), 0);
  assert.equal(await l.balance(l.gateway), 10_000);
});

dbTest('estorno que chega enquanto a confirmação ainda é processada não se perde', async () => {
  const { c, t, l, payment, status } = await setup();
  for (let i = 0; i < 5; i += 1) {
    const id = await payment(1_000, 0, '2026-11-05');
    const first = c.bridge.syncPayment(t, id);
    await status(id, 'REFUNDED');
    await Promise.all([first, c.bridge.syncPayment(t, id)]);
  }
  assert.equal(await l.balance(l.gateway), 0);
});

dbTest('sem conta de recebimento configurada nada é lançado; o histórico entra depois, sem duplicar', async () => {
  const { c, t, u, l, payment, live } = await setup();
  await c.ledgerSettings.put(t, u, { gatewayAccountId: null });
  const id = await payment(5_000, 0, '2026-11-05');
  assert.equal((await c.bridge.syncPayment(t, id)).outcome, 'skipped');
  await c.ledgerSettings.put(t, u, { gatewayAccountId: l.gateway });
  await c.bridge.backfill(t, '2026-01-01', '2027-12-31', { id: u });
  await c.bridge.backfill(t, '2026-01-01', '2027-12-31', { id: u });
  assert.equal((await live()).length, 1);
});

dbTest('a ponte de uma igreja não enxerga pagamento da outra', async () => {
  const { c, payment, live } = await setup();
  const id = await payment(5_000, 0, '2026-11-05');
  const o = await newChurch(c);
  const ol = await newLedger(c, o);
  await c.ledgerSettings.put(o.tenantId, o.userId, { gatewayAccountId: ol.gateway });
  assert.equal((await c.bridge.syncPayment(o.tenantId, id)).outcome, 'skipped');
  assert.equal((await live()).length, 0);
});

dbTest('contribuição das fotos vai para a categoria das fotos (sem escolha, Doações), uma vez só, e o estorno a desfaz', async () => {
  const { c, t, u, l, payment, status, live } = await setup();
  const categories = await c.prisma.ledgerCategory.findMany({ where: { tenantId: t, kind: 'INCOME' }, select: { id: true, systemKey: true } });
  const donations = categories.find((x) => x.systemKey === 'income.donations')!.id;
  const [cotas, photos] = categories.filter((x) => x.systemKey !== 'income.donations' && x.systemKey !== 'income.campaigns').map((x) => x.id);
  const pay = async (type: string) => {
    const id = await payment(2_000, 0, '2026-11-05', { type });
    await c.bridge.syncPayment(t, id);
    await c.bridge.syncPayment(t, id);
    return { id, category: (await live()).filter((e) => e.sourceRef === id).map((e) => e.categoryId) };
  };
  await c.ledgerSettings.put(t, u, { gatewayAccountId: l.gateway, cotasCategoryId: cotas });
  assert.deepEqual((await pay('MEDIA_PHOTO_PACKAGE')).category, [donations]);

  await c.ledgerSettings.put(t, u, { gatewayAccountId: l.gateway, cotasCategoryId: cotas, mediaPhotosCategoryId: photos });
  assert.deepEqual((await pay('PAYMENT')).category, [cotas]);
  const paid = await pay('MEDIA_PHOTO_PACKAGE');
  assert.deepEqual(paid.category, [photos]);
  await status(paid.id, 'REFUNDED');
  assert.equal((await c.bridge.syncPayment(t, paid.id)).outcome, 'canceled');
  assert.equal(await l.balance(l.gateway), 4_000);
});

dbTest('salvar as configurações sem o campo das fotos mantém a categoria; null limpa; categoria de outra igreja é recusada', async () => {
  const { c, t, u, l } = await setup();
  const { id: photos } = await c.prisma.ledgerCategory.findFirstOrThrow({ where: { tenantId: t, kind: 'INCOME' } });
  await c.ledgerSettings.put(t, u, { mediaPhotosCategoryId: photos });
  assert.equal((await c.ledgerSettings.put(t, u, { gatewayAccountId: l.gateway })).mediaPhotosCategoryId, photos);
  assert.equal((await c.ledgerSettings.get(t)).mediaPhotosCategoryId, photos);
  assert.equal((await c.ledgerSettings.put(t, u, { mediaPhotosCategoryId: null })).mediaPhotosCategoryId, null);
  const other = await newChurch(c);
  await newLedger(c, other);
  const { id: foreign } = await c.prisma.ledgerCategory.findFirstOrThrow({ where: { tenantId: other.tenantId, kind: 'INCOME' } });
  await assert.rejects(c.ledgerSettings.put(t, u, { mediaPhotosCategoryId: foreign }), /Categoria padrão não encontrada/);
});
