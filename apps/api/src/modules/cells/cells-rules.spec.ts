import assert from 'node:assert/strict';
import { type Church, type Ctx, dbTest, newChurch, newMember, newUser, services } from '../../testing/gestao-db';
import { newLedger } from '../../testing/gestao-fixtures';
import { addDays, toDay, todayBr, weekdayOf } from './cells.shared';

const today = todayBr();
const ago = (days: number) => addDays(today, -days);

/** Célula de quem se reuniu ontem, com um líder com login e participantes que entraram há 100 dias. */
async function newCell(c: Ctx, ch: Church, o: { name?: string; participants?: number; data?: Record<string, unknown> } = {}) {
  const t = ch.tenantId;
  const leader = await newMember(c, t, { fullName: 'Líder Exemplo', phone: '11900000001' });
  const login = await newUser(c, t, ch.slug, { role: 'TENANT_MEMBER', memberId: leader.id });
  const people = await Promise.all(Array.from({ length: o.participants ?? 2 }, () => newMember(c, t)));
  const cell = await c.prisma.cell.create({
    data: {
      tenantId: t, name: o.name ?? 'Esperança', weekday: weekdayOf(ago(1)), createdAt: toDay(ago(100)),
      leaders: { create: [{ tenantId: t, memberId: leader.id, role: 'LEADER' }] },
      participants: { create: people.map((m) => ({ tenantId: t, memberId: m.id, joinedAt: toDay(ago(100)) })) },
      ...o.data,
    },
  });
  const meeting = (date: string, extra: Record<string, unknown> = {}) => ({ date, speakerMemberId: leader.id, otherTopic: 'Tema', presentMemberIds: [] as string[], ...extra });
  const attendance = async (meetingId: string) =>
    Object.fromEntries((await c.prisma.cellAttendance.findMany({ where: { meetingId } })).map((a) => [a.memberId, a.isVisitor ? 'visitante' : a.present]));
  return { id: cell.id, leaderId: leader.id, login, people: people.map((p) => p.id), meeting, attendance };
}
const noRecess = { reason: null };
const closeOf = (accountId: string, date: string) => ({ accountId, year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });

// ---------- frequência ----------
dbTest('frequência: presentes, ausentes e visitantes; sem data futura, repetida nem gente de fora', async () => {
  const c = services();
  const ch = await newChurch(c);
  const cell = await newCell(c, ch);
  const [ana, bia] = cell.people;
  const visitor = await newMember(c, ch.tenantId, { status: 'VISITOR' });
  const m = await c.meetings.create(cell.login, cell.id, cell.meeting(ago(1), { presentMemberIds: [ana], visitorMemberIds: [visitor.id] }) as never);
  assert.deepEqual(await cell.attendance(m.id), { [ana]: true, [bia]: false, [cell.leaderId]: false, [visitor.id]: 'visitante' });
  const save = (dto: unknown) => c.meetings.create(cell.login, cell.id, dto as never);
  await assert.rejects(save(cell.meeting(ago(1))), /Já existe/);
  await assert.rejects(save(cell.meeting(addDays(today, 1))), /futura/);
  await assert.rejects(save(cell.meeting(ago(8), { presentMemberIds: [visitor.id] })), /não fazem parte/);
  const grid = await c.meetings.grid(cell.login, cell.id, {});
  assert.equal(grid.people.find((p) => p.memberId === ana)?.percent, 100);
  assert.deepEqual([grid.totals.averagePresent, grid.totals.totalVisitors], [1, 1]);
});

dbTest('frequência: corrigir uma reunião antiga não dá falta a quem entrou depois nem apaga a de quem saiu', async () => {
  const c = services();
  const ch = await newChurch(c);
  const cell = await newCell(c, ch);
  const [ana, bia] = cell.people;
  const dto = cell.meeting(ago(30), { presentMemberIds: [ana] });
  const m = await c.meetings.create(cell.login, cell.id, dto as never);
  const late = await newMember(c, ch.tenantId);
  await c.cells.addParticipants(cell.login, cell.id, { memberIds: [late.id], joinedAt: ago(10) });
  const biaPart = await c.prisma.cellParticipant.findFirstOrThrow({ where: { cellId: cell.id, memberId: bia } });
  await c.cells.leaveParticipant(cell.login, cell.id, biaPart.id, { leftAt: ago(5) });
  await c.meetings.update(cell.login, cell.id, m.id, { ...dto, happenings: 'Correção do texto' } as never);
  assert.deepEqual(await cell.attendance(m.id), { [ana]: true, [bia]: false, [cell.leaderId]: false });
});

dbTest('participante não pode sair antes de ter entrado', async () => {
  const c = services();
  const ch = await newChurch(c);
  const cell = await newCell(c, ch, { participants: 1 });
  const p = await c.prisma.cellParticipant.findFirstOrThrow({ where: { cellId: cell.id } });
  await assert.rejects(c.cells.leaveParticipant(cell.login, cell.id, p.id, { leftAt: ago(200) }), /entrada/);
  await c.cells.leaveParticipant(cell.login, cell.id, p.id, { leftAt: ago(100) });
});

dbTest('reunião que vira "não houve" perde presenças, oferta e decisões ainda não acompanhadas', async () => {
  const c = services();
  const ch = await newChurch(c);
  const cell = await newCell(c, ch);
  const m = await c.meetings.create(cell.login, cell.id, cell.meeting(ago(1), { presentMemberIds: cell.people, decisionMemberIds: [cell.people[0]] }) as never);
  assert.equal(await c.prisma.cellConsolidation.count({ where: { tenantId: ch.tenantId } }), 1);
  await c.meetings.update(cell.login, cell.id, m.id, { date: ago(1), canceled: true, cancelReason: 'Chuva' } as never);
  assert.deepEqual(await cell.attendance(m.id), {});
  assert.equal(await c.prisma.cellConsolidation.count({ where: { tenantId: ch.tenantId } }), 0);
});

// ---------- relatório atrasado e recesso ----------
dbTest('relatório atrasado: sem lançamento atrasa; com reunião, com "não houve reunião" ou em recesso, não', async () => {
  const c = services();
  const ch = await newChurch(c);
  const state = async (cellId: string) => {
    const d = await c.cells.detail(ch.user, cellId);
    const s = (await c.supervision.indicators(ch.user, {} as never)).cells.find((x) => x.id === cellId);
    assert.equal(s?.overdue, d.overdue, 'a célula e a supervisão contam igual');
    return d.overdue;
  };
  const [none, held, canceled, recess] = [await newCell(c, ch, { name: 'A' }), await newCell(c, ch, { name: 'B' }), await newCell(c, ch, { name: 'C' }), await newCell(c, ch, { name: 'D' })];
  await c.meetings.create(held.login, held.id, held.meeting(ago(1)) as never);
  await c.meetings.create(canceled.login, canceled.id, { date: ago(1), canceled: true, cancelReason: 'Feriado' } as never);
  await c.planning.createRecess(recess.login, recess.id, { startDate: ago(3), endDate: today, ...noRecess });
  assert.equal(await state(none.id), true);
  assert.equal(await state(held.id), false);
  assert.equal(await state(canceled.id), false);
  assert.equal(await state(recess.id), false);
  assert.equal((await c.cells.detail(ch.user, canceled.id)).lastMeetingDate, null, 'a última reunião continua sendo a que houve');
});

dbTest('recesso: some do calendário da célula; só a coordenação cria o geral', async () => {
  const c = services();
  const ch = await newChurch(c);
  const cell = await newCell(c, ch);
  const range = { from: today, to: addDays(today, 20) };
  const meetings = async () => (await c.planning.calendar(cell.login, cell.id, range)).items.filter((i) => i.kind === 'MEETING').map((i) => i.startDate);
  const before = await meetings();
  assert.ok(before.length >= 2);
  const recess = { startDate: before[0], endDate: before[0], ...noRecess };
  await assert.rejects(c.planning.createRecess(cell.login, null, recess), /coordenação/);
  await c.planning.createRecess(ch.user, null, recess);
  assert.deepEqual(await meetings(), before.slice(1));
});

// ---------- multiplicação ----------
dbTest('multiplicação: exige data, só a coordenação faz, e quem vai deixa a célula de origem com histórico', async () => {
  const c = services();
  const ch = await newChurch(c);
  const cell = await newCell(c, ch, { participants: 3 });
  const [ana, bia, caio] = cell.people;
  const dto = { name: 'Nova Vida', leaderMemberId: ana, participantMemberIds: [ana, bia] };
  await assert.rejects(c.planning.multiply(ch.user, cell.id, dto), /data de multiplicação/);
  await c.prisma.cell.update({ where: { id: cell.id }, data: { multiplicationDate: toDay(today) } });
  await assert.rejects(c.planning.multiply(cell.login, cell.id, dto), /coordenação/);
  const outsider = await newMember(c, ch.tenantId);
  await assert.rejects(c.planning.multiply(ch.user, cell.id, { ...dto, participantMemberIds: [outsider.id] }), /não participam/);
  const child = await c.planning.multiply(ch.user, cell.id, { ...dto, endMother: true });
  const active = async (cellId: string) => (await c.prisma.cellParticipant.findMany({ where: { cellId, leftAt: null } })).map((p) => p.memberId);
  assert.deepEqual(await active(child.id), [bia]);
  assert.deepEqual(await active(cell.id), [caio]);
  const left = await c.prisma.cellParticipant.findFirstOrThrow({ where: { cellId: cell.id, memberId: bia } });
  assert.match(left.leftReason ?? '', /Nova Vida/);
  const [mother, born] = await Promise.all([cell.id, child.id].map((id) => c.prisma.cell.findUniqueOrThrow({ where: { id }, include: { leaders: true } })));
  assert.deepEqual([mother.status, mother.multiplicationDate], ['MULTIPLIED', null]);
  assert.deepEqual([born.originCellId, born.leaders.map((l) => l.memberId)], [cell.id, [ana]]);
  await assert.rejects(c.meetings.create(ch.user, cell.id, cell.meeting(today) as never), /encerrada/);
});

// ---------- oferta → financeiro ----------
async function offeringCase(c: Ctx) {
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  const cell = await newCell(c, ch);
  await c.offering.putSettings(ch.user, { offeringAccountId: l.bank } as never);
  const dto = (cents: number, date = ago(1)) => cell.meeting(date, { offeringCents: cents }) as never;
  const live = () => c.prisma.ledgerEntry.findMany({ where: { tenantId: ch.tenantId, source: 'CELL', status: { not: 'CANCELED' } } });
  return { ch, l, cell, dto, live };
}

dbTest('oferta da célula vira uma receita paga; corrigir troca o lançamento e zerar cancela', async () => {
  const c = services();
  const { ch, l, cell, dto, live } = await offeringCase(c);
  const m = await c.meetings.create(cell.login, cell.id, dto(5_000));
  assert.equal(m.ledger.status, 'SYNCED');
  assert.equal(await l.balance(l.bank), 105_000);
  await c.meetings.update(cell.login, cell.id, m.id, dto(5_000));
  assert.equal(await c.prisma.ledgerEntry.count({ where: { tenantId: ch.tenantId, source: 'CELL' } }), 1, 'salvar sem mudar o valor não mexe no caixa');
  await c.meetings.update(cell.login, cell.id, m.id, dto(7_000));
  assert.deepEqual((await live()).map((e) => [e.kind, e.status, e.amountCents]), [['INCOME', 'PAID', 7_000]]);
  assert.equal(await l.balance(l.bank), 107_000);
  await c.meetings.update(cell.login, cell.id, m.id, dto(0));
  assert.equal((await live()).length, 0);
  assert.equal(await l.balance(l.bank), 100_000);
});

dbTest('oferta: se a correção cai em mês fechado, a receita que já existia continua no caixa', async () => {
  const c = services();
  const { ch, l, cell, dto, live } = await offeringCase(c);
  const m = await c.meetings.create(cell.login, cell.id, dto(5_000));
  const closed = ago(70);
  await c.closes.close(ch.tenantId, ch.userId, closeOf(l.bank, closed));
  const r = await c.meetings.update(cell.login, cell.id, m.id, dto(5_000, closed));
  assert.equal(r.ledger.status, 'FAILED');
  assert.match(r.ledger.message ?? '', /fechad/);
  assert.deepEqual((await live()).map((e) => e.amountCents), [5_000]);
  assert.equal(await l.balance(l.bank), 105_000);
  // Voltando a uma data aberta, acerta sem duplicar.
  assert.equal((await c.meetings.update(cell.login, cell.id, m.id, dto(6_000))).ledger.status, 'SYNCED');
  assert.deepEqual((await live()).map((e) => e.amountCents), [6_000]);
});

dbTest('oferta: sem conta configurada a frequência é salva e avisa; excluir a reunião estorna, menos em mês fechado', async () => {
  const c = services();
  const { ch, l, cell, dto, live } = await offeringCase(c);
  await c.offering.putSettings(ch.user, { offeringAccountId: null } as never);
  const semConta = await c.meetings.create(cell.login, cell.id, dto(1_000, ago(8)));
  assert.equal(semConta.ledger.status, 'NOT_CONFIGURED');
  await c.offering.putSettings(ch.user, { offeringAccountId: l.bank } as never);
  const old = ago(70);
  const [m, locked] = [await c.meetings.create(cell.login, cell.id, dto(2_000)), await c.meetings.create(cell.login, cell.id, dto(3_000, old))];
  await c.closes.close(ch.tenantId, ch.userId, closeOf(l.bank, old));
  await c.meetings.remove(cell.login, cell.id, m.id);
  await assert.rejects(c.meetings.remove(cell.login, cell.id, locked.id), /fechad/);
  assert.deepEqual((await live()).map((e) => e.amountCents), [3_000]);
  assert.equal(await c.prisma.cellMeeting.count({ where: { id: locked.id } }), 1);
});

// ---------- quem vê o quê ----------
dbTest('líder só alcança a própria célula; outra igreja não alcança nenhuma', async () => {
  const c = services();
  const ch = await newChurch(c);
  const [a, b] = [await newCell(c, ch, { name: 'A' }), await newCell(c, ch, { name: 'B' })];
  assert.deepEqual((await c.cells.list(a.login, {} as never)).items.map((x: { id: string }) => x.id), [a.id]);
  await assert.rejects(c.cells.detail(a.login, b.id), /não encontrada/);
  await assert.rejects(c.meetings.create(a.login, b.id, b.meeting(ago(1)) as never), /não encontrada/);
  await assert.rejects(c.offering.putSettings(a.login, {} as never), /coordenação/);
  const o = await newChurch(c);
  await assert.rejects(c.cells.detail(o.user, a.id), /não encontrada/);
  await assert.rejects(c.cells.addParticipants(ch.user, a.id, { memberIds: [(await newMember(c, o.tenantId)).id] }));
});

dbTest('buscador público: só célula ativa e pública, sem endereço exato, e contato só com autorização', async () => {
  const c = services();
  const ch = await newChurch(c);
  const data = { isPublic: true, street: 'Rua Fictícia', latitude: -23.123456, longitude: -46.654321, district: 'Centro' };
  const open = await newCell(c, ch, { name: 'Pública', data });
  const hidden = await newCell(c, ch, { name: 'Reservada', data: { ...data, isPublic: false } });
  const closed = await newCell(c, ch, { name: 'Encerrada', data: { ...data, status: 'CLOSED' } });
  const contact = await newCell(c, ch, { name: 'Com contato', data: { ...data, publicLeaderContact: true } });
  const { items } = await c.publicCells.list(ch.slug, {});
  assert.deepEqual(items.map((i) => i.id).sort(), [open.id, contact.id].sort());
  const o = items.find((i) => i.id === open.id)!;
  assert.deepEqual([o.latitude, o.longitude, o.contact], [-23.12, -46.65, null]);
  assert.doesNotMatch(JSON.stringify(o), /Rua Fictícia|11900000001|Líder/);
  assert.equal(items.find((i) => i.id === contact.id)?.contact?.phone, '11900000001');
  for (const id of [hidden.id, closed.id]) await assert.rejects(c.publicCells.get(ch.slug, id), /não encontrada/);
});
