import assert from 'node:assert/strict';
import { dbTest, newChurch, services } from '../../../testing/gestao-db';
import { newLedger } from '../../../testing/gestao-fixtures';

const setup = async () => {
  const c = services();
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  const t = ch.tenantId;
  const u = ch.userId;
  await c.ledgerSettings.put(t, u, { titheCategoryId: l.cat('income.tithes'), offeringCategoryId: l.cat('income.offerings') });
  await c.remittance.putConfig(t, u, { percentBps: 1_000, categoryIds: [] });
  const branch = (name: string) => c.prisma.churchBranch.create({ data: { tenantId: t, name } });
  return { c, t, u, l, branch };
};

dbTest('repasse: percentual sobre dízimos e ofertas recebidos no mês, com subcategorias e sem o resto', async () => {
  const { c, t, l } = await setup();
  await l.income(100_000, '2026-10-04');
  await l.income(50_000, '2026-10-31', { categoryId: l.cat('income.offerings.worship') });
  await l.income(70_000, '2026-10-10', { categoryId: l.cat('income.events') }); // fora da base
  await l.income(90_000, '2026-11-01'); // outro mês
  const r = await c.remittance.report(t, '2026-10');
  assert.deepEqual([r.total.baseCents, r.total.dueCents, r.total.balanceCents], [150_000, 15_000, 15_000]);
});

dbTest('repasse: sem categorias escolhidas em lugar nenhum, a base é dízimos e ofertas do plano padrão', async () => {
  const c = services();
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  await c.remittance.putConfig(ch.tenantId, ch.userId, { percentBps: 1_000, categoryIds: [] });
  await l.income(100_000, '2026-11-10');
  await l.income(50_000, '2026-11-11', { categoryId: l.cat('income.offerings.worship') });
  await l.income(70_000, '2026-11-12', { categoryId: l.cat('income.events') });
  const r = await c.remittance.report(ch.tenantId, '2026-11');
  assert.deepEqual([r.configured, r.total.baseCents, r.total.dueCents], [true, 150_000, 15_000]);
});

dbTest('gerar o repasse duas vezes cria uma conta a pagar só; o que foi pago abate do saldo', async () => {
  const { c, t, u, l } = await setup();
  await l.income(100_000, '2026-10-04');
  const a = await c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank });
  const b = await c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank });
  assert.deepEqual([a.created, b.created, a.entryId === b.entryId], [true, false, true]);
  await c.entries.pay(t, u, a.entryId, { paidAt: '2026-11-10' });
  const r = await c.remittance.report(t, '2026-10');
  assert.deepEqual([r.total.paidCents, r.total.balanceCents], [10_000, 0]);
});

dbTest('repasse gerado e cancelado pode ser gerado de novo', async () => {
  const { c, t, u, l } = await setup();
  await l.income(100_000, '2026-10-04');
  const a = await c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank });
  await c.entries.cancel(t, u, a.entryId, { reason: 'Conta errada' });
  assert.equal((await c.remittance.report(t, '2026-10')).total.generated, null);
  const b = await c.remittance.generate(t, u, { month: '2026-10', accountId: l.savings });
  assert.equal(b.created, true);
  assert.notEqual(b.entryId, a.entryId);
  assert.equal((await c.entries.get(t, b.entryId)).status, 'OPEN');
});

dbTest('repasse por filial e pelo total não se somam', async () => {
  const { c, t, u, l, branch } = await setup();
  const f1 = await branch('Filial Norte');
  await l.income(100_000, '2026-10-04', { branchId: f1.id });
  await l.income(40_000, '2026-10-05');
  await c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank, branchId: f1.id });
  await assert.rejects(c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank }), /outro recorte/);
  const r = await c.remittance.report(t, '2026-10');
  assert.equal(r.rows.find((x) => x.branchId === f1.id)?.openCents, 10_000);
  assert.equal(r.total.balanceCents, 4_000);
});

dbTest('repasse não é gerado sem configuração nem sem saldo', async () => {
  const { c, t, u, l } = await setup();
  await assert.rejects(c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank }), /Não há saldo/);
  await c.remittance.putConfig(t, u, { percentBps: null, categoryIds: [] });
  await assert.rejects(c.remittance.generate(t, u, { month: '2026-10', accountId: l.bank }), /Configure o percentual/);
  await assert.rejects(c.remittance.putConfig(t, u, { percentBps: 1_000, categoryIds: [l.cat('expense.fees')] }), /receita/);
});

dbTest('orçamento: realizado é por competência, sem cancelados; grade só aceita dados da própria igreja', async () => {
  const { c, t, u, l } = await setup();
  const water = l.cat('expense.occupancy.water');
  const { id } = await c.budget.create(t, u, { year: 2026 });
  await c.budget.putGrid(t, u, id, { rows: [{ categoryId: water, months: Array(12).fill(10_000) }] });
  await l.expense(12_500, '2026-10-10', { paid: { paidAt: '2026-10-10' } });
  await l.expense(9_999, '2026-10-20');
  const gone = await l.expense(500, '2026-10-21');
  await c.entries.cancel(t, u, gone.id, { reason: 'x' });
  const row = (await c.budget.tracking(t, id)).rows.find((r) => r.categoryId === water)!;
  assert.deepEqual([row.budget[9], row.actual[9], row.actual[8]], [10_000, 22_499, 0]);

  const other = await newChurch(c);
  const ol = await newLedger(c, other);
  await assert.rejects(c.budget.putGrid(t, u, id, { rows: [{ categoryId: ol.cat('expense.occupancy.water'), months: Array(12).fill(1) }] }));
  await assert.rejects(c.budget.grid(other.tenantId, id), /não encontrad/);
  await assert.rejects(c.budget.remove(other.tenantId, other.userId, id), /não encontrad/);
});
