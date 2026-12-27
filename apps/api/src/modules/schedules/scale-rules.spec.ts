import assert from 'node:assert/strict';
import { type Church, type Ctx, dbTest, newChurch, newMember, newUser, services } from '../../testing/gestao-db';
import { day, inDays, newMinistry, newScale } from '../../testing/gestao-fixtures';

const HOUR = 3_600_000;
const person = (c: Ctx, ch: Church, fullName: string) => newMember(c, ch.tenantId, { fullName });
/** Pessoa com login próprio, para agir em "Minhas escalas". */
async function withLogin(c: Ctx, ch: Church, fullName: string) {
  const m = await person(c, ch, fullName);
  const u = await newUser(c, ch.tenantId, ch.slug, { role: 'TENANT_MEMBER', memberId: m.id });
  return { id: m.id, userId: u.userId };
}
const names = (p: Awaited<ReturnType<Ctx['auto']['plan']>>, i = 0) => p.events[i].slots.map((s) => s.assigned.map((a) => a.name));

// ---------- geração automática ----------
dbTest('automática: respeita prioridade, depois quem serviu menos, e ninguém ocupa duas funções no mesmo evento', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som', 'Luz'] });
  const [ana, bia, caio] = [await person(c, ch, 'Ana'), await person(c, ch, 'Bia'), await person(c, ch, 'Caio')];
  await s.volunteer(ana.id, 'Som');
  await s.volunteer(bia.id, 'Som');
  await s.volunteer(caio.id, 'Som', 4);
  await s.volunteer(bia.id, 'Luz');
  await s.volunteer(ana.id, 'Luz', 5);
  // Ana serviu há três semanas: entre iguais, a vez é da Bia. Na Luz sobra Ana, porque Bia já está no evento.
  const past = await newScale(c, ch, { roles: ['Som'], ministryId: s.ministryId, roleIds: s.roleIds, startsAt: inDays(-21) });
  await past.schedule(ana.id, 'Som');
  const dto = { ministryId: s.ministryId, eventIds: [s.eventId] };
  assert.deepEqual(names(await c.auto.plan(ch.tenantId, dto)), [['Bia'], ['Ana']]);
  assert.equal(await c.prisma.scaleVolunteering.count({ where: { eventId: s.eventId } }), 0, 'a prévia não grava');
});

dbTest('automática: bloqueio, indisponibilidade e recusa anterior deixam a vaga em aberto, com o motivo', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const [ana, bia, caio] = [await person(c, ch, 'Ana'), await person(c, ch, 'Bia'), await person(c, ch, 'Caio')];
  for (const m of [ana, bia, caio]) await s.volunteer(m.id, 'Som');
  await c.prisma.scaleBlock.create({ data: { tenantId: ch.tenantId, memberId: ana.id, startsAt: new Date(s.startsAt.getTime() - HOUR), endsAt: new Date(s.startsAt.getTime() + HOUR) } });
  await c.prisma.scaleAvailability.create({ data: { tenantId: ch.tenantId, memberId: bia.id, weekday: s.startsAt.getUTCDay(), period: 'MORNING' } });
  await s.schedule(caio.id, 'Som', 'DECLINED');
  const p = await c.auto.plan(ch.tenantId, { ministryId: s.ministryId, eventIds: [s.eventId] });
  const slot = p.events[0].slots[0];
  assert.deepEqual([slot.assigned.length, slot.missing], [0, 1]);
  assert.deepEqual(slot.reasons.map((r) => r.code).sort(), ['BLOCKED', 'UNAVAILABLE']);
});

dbTest('automática: compromisso que começa antes do primeiro evento escolhido também conta como conflito e no limite semanal', async () => {
  const c = services();
  const ch = await newChurch(c);
  // Quarta-feira da semana que vem, para caber segunda e terça na mesma semana.
  const wed = new Date(inDays(7).getTime());
  wed.setUTCDate(wed.getUTCDate() + ((3 - new Date(wed.getTime() - 3 * HOUR).getUTCDay() + 7) % 7));
  const s = await newScale(c, ch, { roles: ['Som'], startsAt: wed });
  const other = await newMinistry(c, ch, 'Recepção');
  const busyAt = async (memberId: string, startsAt: Date, endsAt: Date) => {
    const o = await newScale(c, ch, { roles: ['Porta'], ministryId: other.id, startsAt, endsAt });
    await o.schedule(memberId, 'Porta');
  };
  const [ana, bia] = [await person(c, ch, 'Ana'), await person(c, ch, 'Bia')];
  for (const m of [ana, bia]) await s.volunteer(m.id, 'Som');
  const at = (days: number, hours = 0) => new Date(wed.getTime() + days * 24 * HOUR + hours * HOUR);
  await busyAt(ana.id, at(0, -1), at(0, 1)); // ainda está em outro evento quando este começa
  await busyAt(bia.id, at(-2), at(-2, 1)); // segunda e terça: já são os 2 dias do limite
  await busyAt(bia.id, at(-1), at(-1, 1));
  const p = await c.auto.plan(ch.tenantId, { ministryId: s.ministryId, eventIds: [s.eventId] });
  assert.equal(p.totals.assigned, 0);
  assert.deepEqual(p.events[0].slots[0].reasons.map((r) => r.code).sort(), ['CONFLICT', 'WEEKLY_LIMIT']);
});

dbTest('automática: aplicar grava só o que a prévia permite e repetir não duplica', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const ana = await person(c, ch, 'Ana');
  const intruso = await person(c, ch, 'Sem função');
  await s.volunteer(ana.id, 'Som');
  const dto = { ministryId: s.ministryId, eventIds: [s.eventId], pairs: [ana.id, intruso.id].map((memberId) => ({ slotId: s.slotIds.Som, memberId })) };
  assert.deepEqual(await c.auto.apply(ch.tenantId, ch.userId, dto), { created: 1, skipped: 1 });
  assert.deepEqual(await c.auto.apply(ch.tenantId, ch.userId, dto), { created: 0, skipped: 2 });
  const o = await newChurch(c);
  await assert.rejects(c.auto.plan(o.tenantId, { ministryId: s.ministryId, eventIds: [s.eventId] }), /não encontrad/);
});

// ---------- escalar à mão ----------
dbTest('escalar quem tem outro evento no horário pede confirmação e guarda o aviso', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const o = await newScale(c, ch, { roles: ['Porta'], startsAt: new Date(s.startsAt.getTime() + HOUR) });
  const ana = await person(c, ch, 'Ana');
  await s.volunteer(ana.id, 'Som');
  await o.schedule(ana.id, 'Porta');
  const ask = await c.grid.assign(ch.tenantId, ch.userId, { slotId: s.slotIds.Som, memberId: ana.id });
  assert.ok(!ask.ok && ask.warnings.some((w) => w.code === 'CONFLICT'));
  assert.equal(await c.prisma.scaleVolunteering.count({ where: { eventId: s.eventId } }), 0);
  const done = await c.grid.assign(ch.tenantId, ch.userId, { slotId: s.slotIds.Som, memberId: ana.id, confirm: true });
  assert.ok(done.ok);
  assert.match((await c.prisma.scaleVolunteering.findUniqueOrThrow({ where: { id: done.id } })).warning ?? '', /CONFLICT/);
});

dbTest('quem recusou libera a vaga; se ela for ocupada, não dá para voltar atrás e passar do máximo', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const ana = await withLogin(c, ch, 'Ana');
  const [bia, caio] = [await person(c, ch, 'Bia'), await person(c, ch, 'Caio')];
  for (const id of [ana.id, bia.id, caio.id]) await s.volunteer(id, 'Som');
  const v = await s.schedule(ana.id, 'Som', 'PENDING');
  const token = (await c.tokens.issueMany(ch.tenantId, [{ volunteeringId: v.id, expiresAt: inDays(9) }])).get(v.id)!;
  await c.mine.decline(ch.tenantId, ana.userId, v.id, {});
  assert.equal(((await c.events.get(ch.tenantId, s.eventId)) as { ministries: { filled: number }[] }).ministries[0].filled, 0);
  const r = await c.grid.assign(ch.tenantId, ch.userId, { slotId: s.slotIds.Som, memberId: bia.id });
  assert.ok(r.ok);
  await assert.rejects(c.grid.assign(ch.tenantId, ch.userId, { slotId: s.slotIds.Som, memberId: caio.id }), /completa/);
  await assert.rejects(c.mine.confirm(ch.tenantId, ana.userId, v.id), /preenchida/);
  await assert.rejects(c.publicScale.respond(token, { action: 'CONFIRM' }), /preenchida/);
  // Vaga livre de novo: aí pode.
  await c.grid.remove(ch.tenantId, ch.userId, r.id, false);
  await c.publicScale.respond(token, { action: 'CONFIRM' });
  assert.equal((await c.prisma.scaleVolunteering.findUniqueOrThrow({ where: { id: v.id } })).status, 'CONFIRMED');
});

dbTest('aplicar o time preenche a vaga de quem recusou e pula quem não cabe', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const [ana, bia, caio] = [await person(c, ch, 'Ana'), await person(c, ch, 'Bia'), await person(c, ch, 'Caio')];
  for (const m of [ana, bia, caio]) await s.volunteer(m.id, 'Som');
  await s.schedule(ana.id, 'Som', 'DECLINED');
  const team = await c.prisma.scaleTeam.create({
    data: { tenantId: ch.tenantId, ministryId: s.ministryId, name: 'Equipe A', members: { create: [bia, caio].map((m) => ({ tenantId: ch.tenantId, memberId: m.id, roleId: s.roleIds.Som })) } },
  });
  const r = await c.teams.apply(ch.tenantId, ch.userId, team.id, s.eventId);
  assert.deepEqual([r.added.length, r.skipped.map((x) => x.reason)], [1, ['vaga já completa']]);
});

// ---------- trocas ----------
async function swapCase(c: Ctx, startsAt?: Date) {
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'], startsAt });
  const [ana, bia, caio] = [await withLogin(c, ch, 'Ana'), await withLogin(c, ch, 'Bia'), await withLogin(c, ch, 'Caio')];
  for (const m of [ana, bia, caio]) await s.volunteer(m.id, 'Som');
  const v = await s.schedule(ana.id, 'Som', 'CONFIRMED');
  const holder = async () => {
    const x = await c.prisma.scaleVolunteering.findUniqueOrThrow({ where: { id: v.id } });
    return [x.memberId, x.status];
  };
  return { ch, s, ana, bia, caio, v, holder };
}

dbTest('troca: quem aceita assume a vaga; o link antigo morre', async () => {
  const c = services();
  const { ch, ana, bia, v, holder } = await swapCase(c);
  const token = (await c.tokens.issueMany(ch.tenantId, [{ volunteeringId: v.id, expiresAt: inDays(9) }])).get(v.id)!;
  const sw = await c.swaps.request(ch.tenantId, ana.userId, v.id, {});
  await assert.rejects(c.swaps.accept(ch.tenantId, ana.userId, sw.id), /própria troca/);
  await c.swaps.accept(ch.tenantId, bia.userId, sw.id);
  assert.deepEqual(await holder(), [bia.id, 'CONFIRMED']);
  await assert.rejects(c.publicScale.view(token), /inválido/);
});

dbTest('troca: dois aceitando ao mesmo tempo, só um assume e só um recebe a confirmação', async () => {
  const c = services();
  const { ch, ana, bia, caio, v, holder } = await swapCase(c);
  const sw = await c.swaps.request(ch.tenantId, ana.userId, v.id, {});
  const r = await Promise.allSettled([bia, caio].map((m) => c.swaps.accept(ch.tenantId, m.userId, sw.id)));
  const won = r.findIndex((x) => x.status === 'fulfilled');
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const saved = await c.prisma.scaleSwapRequest.findUniqueOrThrow({ where: { id: sw.id } });
  assert.equal(saved.replacementMemberId, [bia, caio][won].id);
  assert.deepEqual(await holder(), [[bia, caio][won].id, 'CONFIRMED']);
});

dbTest('troca com aprovação: a vaga só muda quando o líder aprova; recusar reabre o pedido', async () => {
  const c = services();
  const { ch, ana, bia, v, holder } = await swapCase(c);
  await c.scaleSettings.updateTenant(ch.tenantId, ch.userId, { swapRequiresApproval: true });
  const sw = await c.swaps.request(ch.tenantId, ana.userId, v.id, { suggestedMemberId: bia.id });
  assert.equal((await c.swaps.accept(ch.tenantId, bia.userId, sw.id)).status, 'WAITING_APPROVAL');
  assert.deepEqual(await holder(), [ana.id, 'SWAP_REQUESTED']);
  await c.swaps.decline(ch.tenantId, ch.userId, sw.id);
  await assert.rejects(c.swaps.approve(ch.tenantId, ch.userId, sw.id), /aguardando aprovação/);
  await c.swaps.accept(ch.tenantId, bia.userId, sw.id);
  await c.swaps.approve(ch.tenantId, ch.userId, sw.id);
  assert.deepEqual(await holder(), [bia.id, 'CONFIRMED']);
});

dbTest('troca: fora do prazo é recusada, cancelar devolve a situação e ninguém mexe na escala alheia', async () => {
  const c = services();
  const late = await swapCase(c, inDays(1));
  await assert.rejects(c.swaps.request(late.ch.tenantId, late.ana.userId, late.v.id, {}), /prazo/);
  const { ch, ana, bia, v, holder } = await swapCase(c);
  await assert.rejects(c.swaps.request(ch.tenantId, bia.userId, v.id, {}), /não encontrad/);
  await assert.rejects(c.mine.confirm(ch.tenantId, bia.userId, v.id), /não encontrad/);
  await c.prisma.scaleVolunteering.update({ where: { id: v.id }, data: { respondedAt: new Date() } });
  const sw = await c.swaps.request(ch.tenantId, ana.userId, v.id, {});
  await assert.rejects(c.swaps.cancel(ch.tenantId, bia.userId, sw.id), /não encontrad/);
  await c.swaps.cancel(ch.tenantId, ana.userId, sw.id);
  assert.deepEqual(await holder(), [ana.id, 'CONFIRMED']);
});

// ---------- link público ----------
dbTest('link público: só o hash fica no banco, vencido não abre, e mostra só o primeiro nome', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const ana = await person(c, ch, 'Ana Exemplo da Silva');
  const v = await s.schedule(ana.id, 'Som', 'PENDING');
  const issue = async (expiresAt: Date) => (await c.tokens.issueMany(ch.tenantId, [{ volunteeringId: v.id, expiresAt }])).get(v.id)!;
  const old = await issue(inDays(9));
  const token = await issue(inDays(9));
  await assert.rejects(c.publicScale.view(old), /inválido/, 'gerar um novo link invalida o anterior');
  const row = await c.prisma.scaleVolunteeringToken.findFirstOrThrow({ where: { volunteeringId: v.id } });
  assert.notEqual(row.tokenHash, token);
  const view = await c.publicScale.view(token);
  assert.equal(view.memberName, 'Ana');
  assert.doesNotMatch(JSON.stringify(view), new RegExp(`${ana.id}|${ch.tenantId}|Silva`));
  await assert.rejects(c.publicScale.view('x'.repeat(43)), /inválido/);
  await assert.rejects(c.publicScale.view(await issue(new Date(Date.now() - 1000))), /inválido/);
});

dbTest('evento adiado: o link já enviado continua valendo até a nova data', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const ana = await person(c, ch, 'Ana');
  await s.volunteer(ana.id, 'Som');
  await c.grid.assign(ch.tenantId, ch.userId, { slotId: s.slotIds.Som, memberId: ana.id });
  await c.grid.notify(ch.tenantId, ch.userId, { ministryId: s.ministryId, eventIds: [s.eventId] });
  await c.events.update(ch.tenantId, ch.userId, s.eventId, { date: day(inDays(40)) });
  const row = await c.prisma.scaleVolunteeringToken.findFirstOrThrow({ where: { tenantId: ch.tenantId } });
  assert.ok(row.expiresAt > inDays(40), row.expiresAt.toISOString());
});

dbTest('evento não aceita filial nem ministério de outra igreja', async () => {
  const c = services();
  const [ch, o] = [await newChurch(c), await newChurch(c)];
  const branch = await c.prisma.churchBranch.create({ data: { tenantId: o.tenantId, name: 'Filial alheia' } });
  const alien = await newMinistry(c, o);
  const dto = { name: 'Culto', date: day(inDays(7)), startTime: '19:00' };
  await assert.rejects(c.events.create(ch.tenantId, ch.userId, { ...dto, ministryIds: [], branchId: branch.id }), /[Ff]ilial/);
  await assert.rejects(c.events.create(ch.tenantId, ch.userId, { ...dto, ministryIds: [alien.id] }), /ministério/);
});
