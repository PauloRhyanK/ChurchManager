import assert from 'node:assert/strict';
import { dbTest, newChurch, newMember, newUser, services } from '../../../testing/gestao-db';
import { newLedger } from '../../../testing/gestao-fixtures';

const setup = async () => {
  const c = services();
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  const second = await newUser(c, ch.tenantId, ch.slug);
  const t = ch.tenantId;
  const u = ch.userId;
  const count = async (occurredAt = '2026-10-04T22:00:00.000Z') => (await c.cashCounts.create(t, u, { title: 'Culto de domingo', occurredAt, accountId: l.savings })).id;
  return { c, t, u, u2: second.userId, l, count };
};

dbTest('contagem: outra pessoa confere, diferença exige motivo e postar duas vezes lança uma', async () => {
  const { c, t, u, u2, l, count } = await setup();
  const giver = await newMember(c, t);
  const id = await count();
  const cat = l.cat('income.offerings.worship');
  await c.cashCounts.putLines(t, u, id, [
    { categoryId: cat, paymentMethod: 'CASH', amountCents: 3_000 },
    { categoryId: cat, paymentMethod: 'CASH', amountCents: 2_000 },
    { categoryId: l.cat('income.tithes'), paymentMethod: 'PIX', amountCents: 10_000, memberId: giver.id },
  ]);
  await assert.rejects(c.cashCounts.post(t, u, id), /conferida/);
  await assert.rejects(c.cashCounts.confer(t, u, id, { conferredTotalCents: 15_000 }), /outra pessoa/);
  await assert.rejects(c.cashCounts.confer(t, u2, id, { conferredTotalCents: 14_000 }), /justificativa/);
  await c.cashCounts.confer(t, u2, id, { conferredTotalCents: 15_000 });
  await Promise.all([c.cashCounts.post(t, u, id), c.cashCounts.post(t, u, id)]);
  await c.cashCounts.post(t, u, id);
  assert.equal(await l.balance(l.savings), 15_000);
  const entries = await c.prisma.ledgerEntry.findMany({ where: { tenantId: t, cashCountId: id }, orderBy: { amountCents: 'asc' } });
  assert.deepEqual(entries.map((e) => [e.amountCents, e.memberId]), [[5_000, null], [10_000, giver.id]]);
  // 22h UTC de domingo ainda é domingo em São Paulo.
  assert.equal(entries[0].paidAt?.toISOString().slice(0, 10), '2026-10-04');
});

dbTest('cancelar contagem postada estorna tudo; com um lançamento em mês fechado, não estorna pela metade', async () => {
  const { c, t, u, u2, l, count } = await setup();
  const id = await count();
  await c.cashCounts.putLines(t, u, id, [
    { categoryId: l.cat('income.tithes'), paymentMethod: 'CASH', amountCents: 1_000 },
    { categoryId: l.cat('income.offerings.worship'), paymentMethod: 'CASH', amountCents: 2_000 },
  ]);
  await c.cashCounts.confer(t, u2, id, { conferredTotalCents: 3_000 });
  await c.cashCounts.post(t, u, id);
  await c.closes.close(t, u, { accountId: l.savings, year: 2026, month: 10 });
  await assert.rejects(c.cashCounts.cancel(t, u, id, 'Erro', true), /Período fechado/);
  assert.equal(await l.balance(l.savings), 3_000);
  await c.closes.reopen(t, u, { accountId: l.savings, year: 2026, month: 10, reason: 'Erro' });
  await c.cashCounts.cancel(t, u, id, 'Erro', true);
  assert.equal(await l.balance(l.savings), 0);
});

dbTest('contagem conferida cuja postagem parou no meio não é cancelada deixando lançamento vivo', async () => {
  const { c, t, u, u2, l, count } = await setup();
  const id = await count();
  await c.cashCounts.putLines(t, u, id, [{ categoryId: l.cat('income.tithes'), paymentMethod: 'CASH', amountCents: 1_000 }]);
  await c.cashCounts.confer(t, u2, id, { conferredTotalCents: 1_000 });
  await c.cashCounts.post(t, u, id);
  // Estado deixado por uma queda depois de criar o lançamento e antes de marcar POSTED.
  await c.prisma.ledgerCashCount.update({ where: { id }, data: { status: 'CONFERRED' } });
  await assert.rejects(c.cashCounts.cancel(t, u, id, 'Desisti', false), /já tem lançamento no caixa/);
  assert.equal(await l.balance(l.savings), 1_000);
});

dbTest('dízimo rápido: entra pago, desfaz com estorno e não aceita membro de outra igreja', async () => {
  const { c, t, u, l } = await setup();
  const m = await newMember(c, t);
  const base = { categoryId: l.cat('income.tithes'), amountCents: 5_000, paymentMethod: 'PIX' as const, date: '2026-11-01', accountId: l.savings };
  const row = await c.tithes.createQuick(t, u, { ...base, memberId: m.id });
  assert.equal((await c.tithes.statement(t, m.id, 2026)).totalCents, 5_000);
  await c.tithes.undoQuick(t, u, row.id);
  assert.equal((await c.tithes.statement(t, m.id, 2026)).totalCents, 0);
  assert.equal(await l.balance(l.savings), 0);
  const o = await newChurch(c);
  const theirs = await newMember(c, o.tenantId);
  await assert.rejects(c.tithes.createQuick(t, u, { ...base, memberId: theirs.id }), /Membro não encontrado/);
  await assert.rejects(c.tithes.statement(t, theirs.id, 2026), /não encontrad/);
});
