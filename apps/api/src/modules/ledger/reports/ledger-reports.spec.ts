import assert from 'node:assert/strict';
import { dbTest, newChurch, services } from '../../../testing/gestao-db';
import { newLedger } from '../../../testing/gestao-fixtures';

const setup = async () => {
  const c = services();
  const ch = await newChurch(c);
  return { c, t: ch.tenantId, u: ch.userId, l: await newLedger(c, ch) };
};
const oct = { from: '2026-10-01', to: '2026-10-31' };

dbTest('relatórios filtrados por centro de custo contam só a parte do rateio dele', async () => {
  const { c, t, u, l } = await setup();
  const a = await c.catalog.createCostCenter(t, u, { name: 'Louvor' });
  const b = await c.catalog.createCostCenter(t, u, { name: 'Infantil' });
  await l.expense(10_000, '2026-10-10', { paid: { paidAt: '2026-10-10' }, splits: [{ costCenterId: a.id, amountCents: 3_000 }, { costCenterId: b.id, amountCents: 7_000 }] });
  const q = { ...oct, costCenterId: a.id } as never;
  const dre = await c.reports.dre(t, q);
  assert.equal(dre.lines.find((x) => x.key === 'total-EXPENSE')?.totalCents, 3_000);
  assert.equal((await c.reports.byCategory(t, q)).totalCents, 3_000);
  assert.equal((await c.reports.bySupplier(t, q)).totalCents, 3_000);
  assert.equal((await c.reports.cashFlow(t, q)).months[0].outCents, 3_000);
  assert.equal((await c.reports.costCenters(t, q)).totals.expenseCents, 3_000);
  assert.equal((await c.reports.accountability(t, q)).topExpenses[0].amountCents, 3_000);
  // Sem o filtro, o lançamento inteiro.
  assert.equal((await c.reports.byCategory(t, oct as never)).totalCents, 10_000);
});

dbTest('prestação de contas fecha: saldo inicial + entradas − saídas = saldo final, mesmo com conta arquivada depois', async () => {
  const { c, t, u, l } = await setup();
  await l.income(20_000, '2026-10-05');
  await l.income(5_000, '2026-10-06', { accountId: l.savings });
  await l.expense(8_000, '2026-10-10', { paid: { paidAt: '2026-10-10' } });
  await c.entries.transfer(t, u, { fromAccountId: l.savings, toAccountId: l.bank, amountCents: 5_000, date: '2026-10-20' });
  const old = await l.account('Conta antiga', 'BANK', 7_000);
  await l.income(3_000, '2026-10-07', { accountId: old.id });
  await c.accounts.setArchived(t, u, l.savings, true);
  await c.accounts.setArchived(t, u, old.id, true);
  const r = await c.reports.accountability(t, oct as never);
  assert.equal(r.resultCents, 20_000);
  assert.equal(r.closingCents - r.openingCents, r.resultCents);
  const flow = await c.reports.cashFlow(t, { from: '2026-10-01', to: '2026-10-31' } as never);
  assert.equal(flow.openingCents, 107_000);
  assert.equal(flow.closingCents, 127_000);
});

dbTest('competência e caixa contam meses diferentes; cancelado e em aberto ficam fora do caixa', async () => {
  const { c, t, u, l } = await setup();
  const e = await l.expense(4_000, '2026-10-30');
  await c.entries.pay(t, u, e.id, { paidAt: '2026-11-03' });
  await l.expense(9_000, '2026-10-15');
  const gone = await l.income(1_000, '2026-10-02');
  await c.entries.cancel(t, u, gone.id, { reason: 'x' });
  assert.equal((await c.reports.byCategory(t, oct as never)).totalCents, 0);
  assert.equal((await c.reports.byCategory(t, { ...oct, basis: 'competence' } as never)).totalCents, 13_000);
});

dbTest('histórico de fechamento filtra a conta antes de paginar', async () => {
  const { c, t, u, l } = await setup();
  await c.closes.close(t, u, { accountId: l.savings, year: 2026, month: 8 });
  for (const month of [8, 9, 10]) await c.closes.close(t, u, { accountId: l.bank, year: 2026, month });
  const h = await c.closes.history(t, { accountId: l.savings, page: 1, limit: 2 });
  assert.equal(h.items.length, 1);
  assert.equal(h.total, 1);
});

dbTest('relatórios não misturam igrejas', async () => {
  const { c, l } = await setup();
  await l.income(20_000, '2026-10-05');
  const o = await newChurch(c);
  await newLedger(c, o);
  assert.equal((await c.reports.accountability(o.tenantId, oct as never)).incomeCents, 0);
  assert.equal((await c.reports.accountability(o.tenantId, { ...oct, accountId: l.bank } as never)).accounts.length, 0);
});
