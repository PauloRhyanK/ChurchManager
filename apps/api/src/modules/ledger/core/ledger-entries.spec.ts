import assert from 'node:assert/strict';
import { dbTest, newChurch, newMember, services } from '../../../testing/gestao-db';
import { newLedger } from '../../../testing/gestao-fixtures';

const setup = async () => {
  const c = services();
  const ch = await newChurch(c);
  return { c, ch, t: ch.tenantId, u: ch.userId, l: await newLedger(c, ch) };
};

dbTest('pagar com juros, multa e desconto move o saldo pelo valor pago; desfazer devolve', async () => {
  const { c, t, u, l } = await setup();
  const e = await l.expense(10_000, '2026-11-10');
  assert.equal(await l.balance(l.bank), 100_000);
  const paid = await c.entries.pay(t, u, e.id, { paidAt: '2026-11-12', interestCents: 300, fineCents: 200, discountCents: 100 });
  assert.equal(paid.paidAmountCents, 10_400);
  assert.equal(await l.balance(l.bank), 89_600);
  await assert.rejects(c.entries.pay(t, u, e.id, { paidAt: '2026-11-12' }), /já está pago/);
  await c.entries.unpay(t, u, e.id);
  assert.equal(await l.balance(l.bank), 100_000);
});

dbTest('estorno (cancelamento) de receita paga tira o valor do saldo e não pode ser repetido', async () => {
  const { c, t, u, l } = await setup();
  const e = await l.income(5_000, '2026-11-08');
  assert.equal(await l.balance(l.bank), 105_000);
  await c.entries.cancel(t, u, e.id, { reason: 'Lançado em dobro' });
  assert.equal(await l.balance(l.bank), 100_000);
  await assert.rejects(c.entries.cancel(t, u, e.id, { reason: 'De novo' }), /já está cancelado/);
  await assert.rejects(c.entries.pay(t, u, e.id, { paidAt: '2026-11-09' }), /cancelado/);
});

dbTest('transferência move entre contas sem criar receita nem despesa e só é desfeita por cancelamento', async () => {
  const { c, t, u, l } = await setup();
  const tr = await c.entries.transfer(t, u, { fromAccountId: l.bank, toAccountId: l.savings, amountCents: 30_000, date: '2026-11-05' });
  assert.equal(await l.balance(l.bank), 70_000);
  assert.equal(await l.balance(l.savings), 30_000);
  const dre = await c.reports.dre(t, { from: '2026-11-01', to: '2026-11-30' } as never);
  assert.equal(dre.lines.find((x) => x.key === 'result')?.totalCents, 0);
  await assert.rejects(c.entries.unpay(t, u, tr.id), /Cancele a transferência/);
  await assert.rejects(c.entries.transfer(t, u, { fromAccountId: l.bank, toAccountId: l.bank, amountCents: 1, date: '2026-11-05' }), /contas diferentes/);
  await c.entries.cancel(t, u, tr.id, { reason: 'Engano' });
  assert.equal(await l.balance(l.bank), 100_000);
  assert.equal(await l.balance(l.savings), 0);
});

dbTest('mês fechado recusa pagar, desfazer, cancelar, editar, criar pago e transferir; reabrir libera', async () => {
  const { c, t, u, l } = await setup();
  const paid = await l.income(5_000, '2026-10-08');
  const open = await l.expense(2_000, '2026-10-20');
  const close = await c.closes.close(t, u, { accountId: l.bank, year: 2026, month: 10 });
  assert.equal(close.closingBalanceCents, 105_000);

  const blocked = [
    () => c.entries.pay(t, u, open.id, { paidAt: '2026-10-21' }),
    () => c.entries.unpay(t, u, paid.id),
    () => c.entries.cancel(t, u, paid.id, { reason: 'x' }),
    () => c.entries.update(t, u, paid.id, { description: 'Outra' }),
    () => l.income(100, '2026-10-31'),
    // A conta de destino também conta: fechado é fechado dos dois lados.
    () => c.entries.transfer(t, u, { fromAccountId: l.savings, toAccountId: l.bank, amountCents: 100, date: '2026-10-15' }),
  ];
  for (const run of blocked) await assert.rejects(run(), /Período fechado/);
  assert.equal(await l.balance(l.bank), 105_000);

  // Outro mês e outra conta seguem livres.
  await c.entries.pay(t, u, open.id, { paidAt: '2026-11-03' });
  await c.closes.reopen(t, u, { accountId: l.bank, year: 2026, month: 10, reason: 'Corrigir oferta' });
  await c.entries.cancel(t, u, paid.id, { reason: 'x' });
  assert.equal(await l.balance(l.bank), 98_000);
});

dbTest('não fecha mês futuro nem mês com despesa aguardando aprovação', async () => {
  const { c, t, u, l } = await setup();
  await c.ledgerSettings.put(t, u, { approvalThresholdCents: 50_000 });
  const e = await l.expense(60_000, '2026-10-10');
  await assert.rejects(c.closes.close(t, u, { accountId: l.bank, year: 2026, month: 10 }), /aguardando aprovação/);
  await assert.rejects(c.closes.close(t, u, { accountId: l.bank, year: 2099, month: 1 }), /ainda não começou/);
  await c.payables.reject(t, u, e.id, 'Sem orçamento');
  await c.closes.close(t, u, { accountId: l.bank, year: 2026, month: 10 });
});

dbTest('despesa a partir do limite só é paga depois de aprovada; subir o valor pede nova aprovação', async () => {
  const { c, t, u, l } = await setup();
  await c.ledgerSettings.put(t, u, { approvalThresholdCents: 50_000 });
  assert.equal((await l.expense(49_999, '2026-11-10')).approvalStatus, 'NOT_REQUIRED');
  const e = await l.expense(50_000, '2026-11-10');
  assert.equal(e.approvalStatus, 'PENDING');
  await assert.rejects(c.entries.pay(t, u, e.id, { paidAt: '2026-11-10' }), /aguardando aprovação/);
  await c.payables.approve(t, u, e.id);
  await assert.rejects(c.payables.approve(t, u, e.id));
  const raised = await c.entries.update(t, u, e.id, { amountCents: 90_000 });
  assert.equal(raised.approvalStatus, 'PENDING');
  await c.payables.reject(t, u, e.id, 'Acima do previsto');
  await assert.rejects(c.entries.pay(t, u, e.id, { paidAt: '2026-11-10' }), /rejeitada/);
});

dbTest('parcelas somam exatamente o total, com o rateio de cada uma fechado', async () => {
  const { c, t, u, l } = await setup();
  const a = await c.catalog.createCostCenter(t, u, { name: 'Louvor' });
  const b = await c.catalog.createCostCenter(t, u, { name: 'Infantil' });
  const { count } = await c.entries.create(t, u, {
    kind: 'EXPENSE', description: 'Mesa de som', amountCents: 10_001, competenceDate: '2026-08-31', dueDate: '2026-08-31', accountId: l.bank,
    categoryId: l.cat('expense.occupancy.water'), installments: { count: 3, intervalMonths: 1 },
    splits: [{ costCenterId: a.id, amountCents: 3_334 }, { costCenterId: b.id, amountCents: 6_667 }],
  });
  assert.equal(count, 3);
  const rows = await c.prisma.ledgerEntry.findMany({ where: { tenantId: t }, include: { splits: true }, orderBy: { installmentNumber: 'asc' } });
  assert.equal(rows.reduce((s, r) => s + r.amountCents, 0), 10_001);
  for (const r of rows) assert.equal(r.splits.reduce((s, x) => s + x.amountCents, 0), r.amountCents);
  // 31/08 → fim de setembro → 31/10: o dia não "escorrega".
  assert.deepEqual(rows.map((r) => r.dueDate?.toISOString().slice(0, 10)), ['2026-08-31', '2026-09-30', '2026-10-31']);
});

dbTest('lançamento automático simultâneo com a mesma origem cria um só e devolve o mesmo para todos', async () => {
  const { c, t, l } = await setup();
  const input = {
    kind: 'INCOME' as const, source: 'ASAAS' as const, sourceRef: 'pay_simultaneo', description: 'Cota', amountCents: 1_000,
    competenceDate: '2026-11-01', accountId: l.gateway, categoryId: l.cat('income.campaigns'), paid: { paidAt: '2026-11-01' },
  };
  const out = await Promise.all([1, 2, 3, 4].map(() => c.entries.createSystemEntry(t, input)));
  assert.equal(new Set(out.map((o) => o.id)).size, 1);
  assert.equal(out.filter((o) => o.created).length, 1);
  assert.equal(await l.balance(l.gateway), 1_000);
});

dbTest('pagar duas vezes ao mesmo tempo registra um pagamento só', async () => {
  const { c, t, u, l } = await setup();
  const e = await l.expense(1_000, '2026-11-10');
  const res = await Promise.allSettled([1, 2, 3].map((n) => c.entries.pay(t, u, e.id, { paidAt: '2026-11-10', interestCents: n })));
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
});

dbTest('encurtar e depois estender uma recorrência não deixa meses sem lançamento', async () => {
  const { c, t, u, l } = await setup();
  await c.entries.create(t, u, {
    kind: 'EXPENSE', description: 'Aluguel', amountCents: 1_000, competenceDate: '2026-09-05', dueDate: '2026-10-05', accountId: l.bank,
    categoryId: l.cat('expense.occupancy.rent'), recurrence: { frequency: 'MONTHLY', endDate: '2027-03-31' },
  });
  const [rec] = await c.entries.listRecurrences(t);
  const dues = async () =>
    (await c.prisma.ledgerEntry.findMany({ where: { recurrenceId: rec.id }, orderBy: { dueDate: 'asc' } })).map((r) => r.dueDate!.toISOString().slice(0, 7));
  assert.deepEqual(await dues(), ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
  await c.entries.updateRecurrence(t, u, rec.id, { endDate: '2026-12-31' });
  assert.deepEqual(await dues(), ['2026-10', '2026-11', '2026-12']);
  await c.entries.updateRecurrence(t, u, rec.id, { endDate: '2027-02-28' });
  await c.entries.extendRecurrences(t);
  assert.deepEqual(await dues(), ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
});

dbTest('nada de uma igreja entra no lançamento da outra, nem é lido por ela', async () => {
  const { c, t, u, l } = await setup();
  const other = await newChurch(c);
  const ol = await newLedger(c, other);
  const theirs = {
    member: (await newMember(c, other.tenantId)).id,
    contact: (await c.prisma.ledgerContact.create({ data: { tenantId: other.tenantId, name: 'Fornecedor Exemplo' } })).id,
    cc: (await c.catalog.createCostCenter(other.tenantId, other.userId, { name: 'Louvor' })).id,
    branch: (await c.prisma.churchBranch.create({ data: { tenantId: other.tenantId, name: 'Filial' } })).id,
  };
  const attempts: Record<string, unknown>[] = [
    { accountId: ol.bank }, { categoryId: ol.cat('income.tithes') }, { contactId: theirs.contact }, { memberId: theirs.member },
    { branchId: theirs.branch }, { splits: [{ costCenterId: theirs.cc, amountCents: 100 }] },
  ];
  for (const a of attempts) await assert.rejects(l.income(100, '2026-11-01', a), (e: Error) => /não encontrad/.test(e.message), JSON.stringify(Object.keys(a)));
  const mine = await l.income(100, '2026-11-01');
  await assert.rejects(c.entries.update(t, u, mine.id, { memberId: theirs.member }), /não encontrad/);
  for (const run of [
    () => c.entries.get(other.tenantId, mine.id),
    () => c.entries.cancel(other.tenantId, other.userId, mine.id, { reason: 'x' }),
    () => c.entries.unpay(other.tenantId, other.userId, mine.id),
    () => c.closes.close(other.tenantId, other.userId, { accountId: l.bank, year: 2026, month: 10 }),
    () => c.entries.transfer(other.tenantId, other.userId, { fromAccountId: ol.bank, toAccountId: l.bank, amountCents: 1, date: '2026-11-01' }),
  ]) await assert.rejects(run(), /não encontrad/);
  assert.equal((await c.entries.list(other.tenantId, {} as never)).total, 0);
});

dbTest('fornecedor e centro de custo não aceitam pessoa, filial, ministério, evento ou célula de outra igreja', async () => {
  const { c, t, u } = await setup();
  const other = (await newChurch(c)).tenantId;
  const member = await newMember(c, other);
  const branch = await c.prisma.churchBranch.create({ data: { tenantId: other, name: 'Filial' } });
  const ministry = await c.prisma.ministry.create({ data: { tenantId: other, name: 'Louvor' } });
  const event = await c.prisma.event.create({ data: { tenantId: other, title: 'Conferência', date: new Date('2026-12-01') } });
  await assert.rejects(c.catalog.createContact(t, u, { name: 'X', memberId: member.id }), /não encontrad/);
  for (const ref of [{ branchId: branch.id }, { ministryId: ministry.id }, { eventId: event.id }]) {
    await assert.rejects(c.catalog.createCostCenter(t, u, { name: 'X', ...ref }), /não encontrad/, JSON.stringify(ref));
  }
  const mine = await c.catalog.createCostCenter(t, u, { name: 'Meu' });
  await assert.rejects(c.catalog.updateCostCenter(t, u, mine.id, { eventId: event.id }), /não encontrad/);
});
