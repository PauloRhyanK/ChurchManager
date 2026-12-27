import assert from 'node:assert/strict';
import test from 'node:test';
import { MembersService } from '../members.service';
import { MembersTimelineService } from '../members-timeline.service';
import { requireReady } from './site-identity';
import { SiteIdentityService } from './site-identity.service';
import { SiteChangeRequestsService } from './site-change-requests.service';
import { SiteProfileService } from './site-profile.service';
import { addMember, ADMIN, CPF, CPF2, day, failure, fakeAudit, fakeDb, OTHER_TENANT, type Row, TENANT, USER, USER2 } from './testing';

const ADDRESS = { zipCode: '29000000', street: 'Rua Teste', streetNumber: '10', complement: null, district: 'Centro', city: 'Vitória', state: 'ES' };

function setup(over: Row = {}) {
  const f = fakeDb();
  const { audit, records } = fakeAudit();
  const timeline = new MembersTimelineService(f.prisma, audit);
  const members = new MembersService(f.prisma, audit, { isConfigured: () => false } as never, timeline);
  f.add('adminUser', { ...ADMIN, tenantId: TENANT.id, name: 'Secretaria', email: 'sec@exemplo.org', passwordHash: 'x' });
  const m = addMember(f, { legacyUserId: USER, siteLinkedAt: new Date(Date.now() - 86_400_000), rg: '123', adminNotes: 'interno', ...over });
  const identity = new SiteIdentityService(f.prisma);
  const who = async (userId = USER) => requireReady(await identity.resolve(TENANT, { userId, email: 'ana@exemplo.org', emailVerified: true }));
  return { f, m, who, records, svc: new SiteProfileService(f.prisma, audit, timeline), team: new SiteChangeRequestsService(f.prisma, audit, members, timeline) };
}

test('perfil: CPF mascarado e nada interno', async () => {
  const s = setup();
  const p = await s.svc.profile(await s.who());
  assert.equal(p.cpfMasked, '***.982.247-**');
  assert.equal(p.birthDate, '1990-05-10');
  assert.equal(p.church.statusLabel, 'Membro');
  assert.doesNotMatch(JSON.stringify(p), new RegExp(`${CPF}|interno|"rg"|${s.m.id}|${USER}`));
});

test('menor ou sem nascimento na ficha: 403 com código em todas as ações', async () => {
  for (const [birthDate, code] of [[day('2020-01-01'), 'MINOR'], [null, 'BIRTH_DATE_REQUIRED']] as const) {
    const s = setup({ birthDate });
    const who = await s.who();
    for (const call of [
      () => s.svc.profile(who),
      () => s.svc.updateContact(who, { phone: '1' }),
      () => s.svc.createChange(who, { field: 'fullName', value: 'Novo Nome' }),
      () => s.svc.cancelChange(who, USER),
    ]) assert.deepEqual(await failure(call), { status: 403, code, state: undefined });
  }
});

test('telefone e endereço mudam na hora, com registro sem os valores', async () => {
  const s = setup();
  const p = await s.svc.updateContact(await s.who(), { phone: '27911112222', address: ADDRESS });
  assert.deepEqual([p.phone, p.address], ['27911112222', ADDRESS]);
  const [t] = s.f.rows('memberTimelineEvent');
  assert.deepEqual([t.kind, t.createdByName, t.meta], ['SITE_CONTACT', 'Membro, pelo site', { phone: true, address: true }]);
  assert.doesNotMatch(JSON.stringify([s.records, t]), /27911112222|Rua Teste/);
  await s.svc.updateContact(await s.who(), { phone: '27911112222' });
  assert.equal(s.f.rows('memberTimelineEvent').length, 1, 'sem mudança, sem registro');
  await s.svc.updateContact(await s.who(), { phone: null });
  assert.deepEqual([s.m.phone, s.m.street], [null, 'Rua Teste']);
  assert.equal((await failure(async () => s.svc.updateContact(await s.who(), {}))).status, 400);
});

test('conta desligada durante a chamada não grava', async () => {
  const s = setup();
  const who = await s.who();
  s.m.legacyUserId = null;
  assert.equal((await failure(() => s.svc.updateContact(who, { phone: '1' }))).state, 'NO_PROFILE');
  assert.equal((await failure(() => s.svc.createChange(who, { field: 'fullName', value: 'Novo Nome' }))).state, 'NO_PROFILE');
  assert.equal(s.m.phone, null);
});

test('correção: valida como a ficha e recusa valor igual', async () => {
  const s = setup();
  const send = async (field: string, value: unknown) => s.svc.createChange(await s.who(), { field, value } as never);
  for (const [field, value] of [
    ['fullName', 'A'], ['fullName', null], ['email', 'sem-arroba'], ['email', ''], ['cpf', '12345678900'], ['birthDate', '2001-02-30'],
    ['birthDate', '2999-01-01'], ['birthDate', null], ['socialName', undefined], ['fullName', 'x'.repeat(256)],
  ] as const) assert.equal((await failure(() => send(field, value))).status, 400, `${field}: ${value}`);
  assert.equal((await failure(() => send('birthDate', '2020-01-01'))).code, 'MINOR');
  for (const [field, value] of [['fullName', ' Ana de Teste '], ['email', 'ANA@exemplo.org'], ['cpf', '529.982.247-25'], ['birthDate', '1990-05-10'], ['socialName', null]] as const)
    assert.equal((await failure(() => send(field, value))).code, 'NO_CHANGE', field);
  assert.equal(s.f.rows('memberChangeRequest').length, 0);
});

test('CPF de outra ficha é aceito como pedido: só a equipe vê o conflito', async () => {
  const s = setup();
  addMember(s.f, { cpf: CPF2, email: null });
  const r = await s.svc.createChange(await s.who(), { field: 'cpf', value: CPF2 });
  assert.equal(r.status, 'PENDING');
  assert.equal((await failure(() => s.team.approve(TENANT.id, ADMIN, r.id))).code, 'CPF_IN_USE');
  assert.equal(s.f.rows('memberChangeRequest')[0].status, 'PENDING');
});

test('pedir de novo o mesmo campo cancela o anterior e apaga os valores', async () => {
  const s = setup();
  await s.svc.createChange(await s.who(), { field: 'fullName', value: 'Nome Um' });
  await s.svc.createChange(await s.who(), { field: 'fullName', value: 'Nome Dois' });
  const [a, b] = s.f.rows('memberChangeRequest');
  assert.deepEqual([a.status, a.requestedValue, b.status, b.requestedValue], ['CANCELED', null, 'PENDING', 'Nome Dois']);
  const list = (await s.svc.profile(await s.who())).changeRequests;
  assert.deepEqual(list.map((x) => [x.id, x.status, x.message]), [[b.id, 'PENDING', null]]);
  assert.doesNotMatch(JSON.stringify(list), /Nome/);
});

test('cancelar correção: só a própria e só pendente', async () => {
  const s = setup();
  addMember(s.f, { cpf: CPF2, legacyUserId: USER2 });
  const r = await s.svc.createChange(await s.who(), { field: 'fullName', value: 'Nome Um' });
  assert.equal((await failure(async () => s.svc.cancelChange(await s.who(USER2), r.id))).status, 404);
  await s.svc.cancelChange(await s.who(), r.id);
  assert.equal((await failure(async () => s.svc.cancelChange(await s.who(), r.id))).code, 'ALREADY_DECIDED');
});

test('aprovar correção: muda a ficha, apaga os valores e audita com CPF mascarado', async () => {
  const s = setup();
  const r = await s.svc.createChange(await s.who(), { field: 'cpf', value: CPF2 });
  assert.equal((await s.team.list(TENANT.id, { page: 1, limit: 20 })).items[0].requestedValue, CPF2);
  assert.equal((await failure(() => s.team.approve(OTHER_TENANT.id, ADMIN, r.id))).status, 404);
  await s.team.approve(TENANT.id, ADMIN, r.id);
  assert.equal(s.m.cpf, CPF2);
  const [row] = s.f.rows('memberChangeRequest');
  assert.deepEqual([row.status, row.previousValue, row.requestedValue, row.decidedById], ['APPROVED', null, null, ADMIN.id]);
  assert.doesNotMatch(JSON.stringify([s.records, s.f.rows('memberTimelineEvent')]), new RegExp(`${CPF}|${CPF2}`));
  assert.ok(s.records.some((x) => (x.after as Row)?.cpf === '***.444.777-**'));
  assert.equal((await failure(() => s.team.approve(TENANT.id, ADMIN, r.id))).status, 409);
});

test('data e nome aprovados gravam pelo caminho da ficha', async () => {
  const s = setup();
  const a = await s.svc.createChange(await s.who(), { field: 'birthDate', value: '1990-05-11' });
  const b = await s.svc.createChange(await s.who(), { field: 'fullName', value: 'Ana Nova' });
  await s.team.approve(TENANT.id, ADMIN, a.id);
  await s.team.approve(TENANT.id, ADMIN, b.id);
  assert.deepEqual([s.m.birthDate.toISOString().slice(0, 10), s.m.fullName], ['1990-05-11', 'Ana Nova']);
});

test('ficha mudou depois do pedido: 409 com o valor atual; a tentativa seguinte vale', async () => {
  const s = setup();
  const r = await s.svc.createChange(await s.who(), { field: 'fullName', value: 'Ana Nova' });
  s.m.fullName = 'Ana Mudada';
  assert.deepEqual([(await failure(() => s.team.approve(TENANT.id, ADMIN, r.id))).code, s.m.fullName], ['VALUE_CHANGED', 'Ana Mudada']);
  assert.equal((await s.team.list(TENANT.id, { page: 1, limit: 20 })).items[0].currentValue, 'Ana Mudada');
  await s.team.approve(TENANT.id, ADMIN, r.id);
  assert.equal(s.m.fullName, 'Ana Nova');
});

test('recusar correção: a pessoa lê a mensagem e a ficha não muda', async () => {
  const s = setup();
  const r = await s.svc.createChange(await s.who(), { field: 'fullName', value: 'Ana Nova' });
  await s.team.reject(TENANT.id, ADMIN, r.id, { message: 'Traga um documento.' });
  const [x] = (await s.svc.profile(await s.who())).changeRequests;
  assert.deepEqual([x.status, x.message, s.m.fullName], ['REJECTED', 'Traga um documento.', 'Ana de Teste']);
});

test('conta nova não vê pedidos feitos pela conta anterior; decididos somem em 30 dias', async () => {
  const s = setup();
  s.f.add('memberChangeRequest', { tenantId: TENANT.id, memberId: s.m.id, field: 'cpf', status: 'REJECTED', message: 'antigo', createdAt: new Date(Date.now() - 2 * 86_400_000), decidedAt: new Date() });
  assert.deepEqual((await s.svc.profile(await s.who())).changeRequests, []);
  s.m.siteLinkedAt = day('2020-01-01');
  assert.equal((await s.svc.profile(await s.who())).changeRequests.length, 1);
  s.f.rows('memberChangeRequest')[0].decidedAt = new Date(Date.now() - 31 * 86_400_000);
  assert.deepEqual((await s.svc.profile(await s.who())).changeRequests, []);
});
