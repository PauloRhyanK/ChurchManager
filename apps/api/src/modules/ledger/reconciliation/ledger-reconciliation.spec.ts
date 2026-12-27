import assert from 'node:assert/strict';
import { dbTest, newChurch, services } from '../../../testing/gestao-db';
import { newLedger } from '../../../testing/gestao-fixtures';

const setup = async () => {
  const c = services();
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  const t = ch.tenantId;
  const u = ch.userId;
  const csv = (rows: [string, number, string][], accountId = l.bank) =>
    c.reconciliation.importCsv(t, u, { accountId, fileName: 'extrato.csv', lines: rows.map(([postedAt, amountCents, memo]) => ({ postedAt, amountCents, memo })) });
  const lines = (accountId = l.bank) => c.prisma.ledgerBankImportLine.findMany({ where: { tenantId: t, accountId }, orderBy: [{ postedAt: 'asc' }, { amountCents: 'asc' }] });
  return { c, ch, t, u, l, csv, lines };
};
const ofx = (trns: { id: string; day: string; amt: string; memo: string }[]) => ({
  originalname: 'extrato.ofx',
  buffer: Buffer.from(
    `OFXHEADER:100\nCHARSET:1252\n\n<OFX><BANKTRANLIST>${trns.map((x) => `<STMTTRN><DTPOSTED>${x.day}<TRNAMT>${x.amt}<FITID>${x.id}<MEMO>${x.memo}</STMTTRN>`).join('')}</BANKTRANLIST></OFX>`,
    'latin1',
  ),
});

dbTest('importar o mesmo extrato OFX ou CSV de novo não duplica', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  const file = ofx([{ id: 'A1', day: '20261103', amt: '-50.00', memo: 'Agua' }, { id: 'A2', day: '20261104', amt: '1.234,56', memo: 'Oferta' }]);
  const first = await c.reconciliation.importOfx(t, u, l.bank, file);
  assert.deepEqual([first.created, first.duplicates], [2, 0]);
  const again = await c.reconciliation.importOfx(t, u, l.bank, file);
  assert.deepEqual([again.created, again.duplicates, again.importId], [0, 2, null]);
  assert.deepEqual((await lines()).map((x) => x.amountCents), [-5_000, 123_456]);

  // Duas tarifas iguais no mesmo dia são dois lançamentos, não repetição.
  const rows: [string, number, string][] = [['2026-11-10', -100, 'Tarifa'], ['2026-11-10', -100, 'Tarifa']];
  assert.equal((await csv(rows, l.savings)).created, 2);
  assert.equal((await csv(rows, l.savings)).created, 0);
});

dbTest('banco que reaproveita o FITID em outro mês não perde lançamento', async () => {
  const { c, t, u, l, lines } = await setup();
  await c.reconciliation.importOfx(t, u, l.bank, ofx([{ id: '0001', day: '20261003', amt: '-50.00', memo: 'Agua' }]));
  const nov = ofx([{ id: '0001', day: '20261103', amt: '-70.00', memo: 'Luz' }]);
  assert.equal((await c.reconciliation.importOfx(t, u, l.bank, nov)).created, 1);
  assert.equal((await c.reconciliation.importOfx(t, u, l.bank, nov)).created, 0);
  assert.equal((await lines()).length, 2);
});

dbTest('conciliar um lançamento em aberto dá baixa na data do extrato e o protege; desfazer libera', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  const e = await l.expense(5_000, '2026-11-10');
  await csv([['2026-11-12', -5_000, 'Conta de água']]);
  const ws = await c.reconciliation.workspace(t, { accountId: l.bank });
  assert.equal(ws.lines[0].suggestion?.entryId, e.id);
  const [line] = await lines();
  await c.reconciliation.match(t, u, line.id, e.id);
  const after = await c.entries.get(t, e.id);
  assert.deepEqual([after.status, after.paidAt, after.reconciled], ['PAID', '2026-11-12', true]);
  await assert.rejects(c.entries.cancel(t, u, e.id, { reason: 'x' }), /conciliado/);
  await assert.rejects(c.entries.unpay(t, u, e.id), /conciliado/);
  await c.reconciliation.undo(t, u, line.id);
  await c.entries.unpay(t, u, e.id);
});

dbTest('não concilia sinal oposto, valor diferente (em aberto ou pago), outra conta nem duas linhas no mesmo lançamento', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  const open = await l.expense(5_000, '2026-11-10');
  const paid = await l.expense(6_000, '2026-11-10', { paid: { paidAt: '2026-11-10' } });
  const income = await l.income(7_000, '2026-11-10');
  const other = await l.income(7_000, '2026-11-10', { accountId: l.savings });
  await csv([['2026-11-10', -7_000, 'a'], ['2026-11-10', -5_500, 'b'], ['2026-11-11', 7_000, 'c'], ['2026-11-12', 7_000, 'd']]);
  const [minus7, minus55, c1, c2] = await lines();
  await assert.rejects(c.reconciliation.match(t, u, minus7.id, income.id), /sinal oposto/);
  await assert.rejects(c.reconciliation.match(t, u, minus55.id, open.id), /Valor diferente/);
  await assert.rejects(c.reconciliation.match(t, u, minus55.id, paid.id), /Valor diferente/);
  await assert.rejects(c.reconciliation.match(t, u, c1.id, other.id), /outra conta/);
  const both = await Promise.allSettled([c1, c2].map((x) => c.reconciliation.match(t, u, x.id, income.id)));
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
});

dbTest('transferência entre dois bancos concilia nos dois extratos', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  const tr = await c.entries.transfer(t, u, { fromAccountId: l.bank, toAccountId: l.savings, amountCents: 9_000, date: '2026-11-05' });
  await csv([['2026-11-05', -9_000, 'TED enviada']]);
  await csv([['2026-11-05', 9_000, 'TED recebida']], l.savings);
  const [out] = await lines();
  const [into] = await lines(l.savings);
  await c.reconciliation.match(t, u, out.id, tr.id);
  const ws = await c.reconciliation.workspace(t, { accountId: l.savings });
  assert.equal(ws.lines[0].suggestion?.entryId, tr.id, 'a outra ponta ainda precisa aparecer');
  await c.reconciliation.match(t, u, into.id, tr.id);
  await c.reconciliation.undo(t, u, out.id);
  await assert.rejects(c.entries.cancel(t, u, tr.id, { reason: 'x' }), /conciliado/);
  await c.reconciliation.undo(t, u, into.id);
  await c.entries.cancel(t, u, tr.id, { reason: 'x' });
});

dbTest('criar lançamento pela linha nasce pago e conciliado, uma vez só', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  await csv([['2026-11-10', -450, 'Tarifa mensal']]);
  const [line] = await lines();
  const dto = { categoryId: l.cat('expense.fees') };
  const res = await Promise.allSettled([1, 2].map(() => c.reconciliation.createEntry(t, u, line.id, dto)));
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await l.balance(l.bank), 99_550);
});

dbTest('linha desfeita e lançamento cancelado: dá para criar de novo com outra categoria', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  await csv([['2026-11-10', -450, 'Tarifa mensal']]);
  const [line] = await lines();
  const a = await c.reconciliation.createEntry(t, u, line.id, { categoryId: l.cat('expense.fees') });
  await c.reconciliation.undo(t, u, line.id);
  // Ainda vale no livro: criar outro duplicaria a despesa.
  await assert.rejects(c.reconciliation.createEntry(t, u, line.id, { categoryId: l.cat('expense.other') }), /já existe|já foi criado/i);
  await c.entries.cancel(t, u, a.entryId, { reason: 'Categoria errada' });
  const b = await c.reconciliation.createEntry(t, u, line.id, { categoryId: l.cat('expense.other') });
  assert.notEqual(b.entryId, a.entryId);
  assert.equal((await c.entries.get(t, b.entryId)).categoryId, l.cat('expense.other'));
  assert.equal(await l.balance(l.bank), 99_550);
});

dbTest('linhas com FITID longo e parecido geram lançamentos distintos', async () => {
  const { c, t, u, l, lines } = await setup();
  const long = 'X'.repeat(98);
  await c.reconciliation.importOfx(t, u, l.bank, ofx([{ id: `${long}1`, day: '20261103', amt: '-10.00', memo: 'a' }, { id: `${long}2`, day: '20261103', amt: '-20.00', memo: 'b' }]));
  for (const x of await lines()) await c.reconciliation.createEntry(t, u, x.id, { categoryId: l.cat('expense.fees') });
  assert.equal(await l.balance(l.bank), 97_000);
});

dbTest('período fechado bloqueia conciliar e desfazer', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  const a = await l.expense(5_000, '2026-10-10');
  const b = await l.expense(6_000, '2026-10-10', { paid: { paidAt: '2026-10-10' } });
  await csv([['2026-10-10', -6_000, 'x'], ['2026-10-10', -5_000, 'y']]);
  const [lb, la] = await lines();
  await c.reconciliation.match(t, u, lb.id, b.id);
  await c.closes.close(t, u, { accountId: l.bank, year: 2026, month: 10 });
  await assert.rejects(c.reconciliation.match(t, u, la.id, a.id), /Período fechado/);
  await assert.rejects(c.reconciliation.undo(t, u, lb.id), /Período fechado/);
  assert.equal((await c.entries.get(t, a.id)).status, 'OPEN');
});

dbTest('extrato de outra igreja é inacessível', async () => {
  const { c, t, u, l, csv, lines } = await setup();
  const imp = await csv([['2026-11-10', 100, 'x']]);
  const [line] = await lines();
  const o = await newChurch(c);
  await assert.rejects(c.reconciliation.workspace(o.tenantId, { accountId: l.bank }), /não encontrad/);
  await assert.rejects(c.reconciliation.ignore(o.tenantId, o.userId, line.id), /não encontrad/);
  await assert.rejects(c.reconciliation.removeImport(o.tenantId, o.userId, imp.importId!), /não encontrad/);
  await c.reconciliation.ignore(t, u, line.id);
  await assert.rejects(c.reconciliation.removeImport(t, u, imp.importId!), /desfaça antes/);
});
