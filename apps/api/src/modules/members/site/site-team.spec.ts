import assert from 'node:assert/strict';
import test from 'node:test';
import { MembersTimelineService } from '../members-timeline.service';
import { SiteIdentityService } from './site-identity.service';
import { SiteLinkRequestsService } from './site-link-requests.service';
import { SiteLinkService } from './site-link.service';
import { SiteNotifier } from './site-notifier';
import {
  addMember, ADMIN, CPF, CPF2, day, errorInfo, failure, fakeAudit, fakeDb, fakeMailer, flush, OTHER_TENANT, type Row, SECRET, TENANT, USER, USER2, withEnv,
} from './testing';

const run = (fn: () => Promise<void>) => () => withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET, MEMBER_AREA_AUTO_LINK: undefined }, fn);

function setup() {
  const f = fakeDb();
  const { audit, records } = fakeAudit();
  const mail = fakeMailer();
  const timeline = new MembersTimelineService(f.prisma, audit);
  const notifier = new SiteNotifier(mail.mailer);
  f.add('tenant', { id: TENANT.id, name: TENANT.name, slug: TENANT.slug });
  f.add('adminUser', { ...ADMIN, tenantId: TENANT.id, name: 'Secretaria', email: 'sec@exemplo.org', passwordHash: 'x' });
  const identity = new SiteIdentityService(f.prisma);
  const who = (userId = USER, email = 'conta@exemplo.org') => identity.resolve(TENANT, { userId, email, emailVerified: true });
  const ask = async (userId = USER, body: Row = {}) => {
    await new SiteLinkService(f.prisma, audit, timeline, notifier).request(await who(userId), {
      fullName: 'Ana de Teste', cpf: CPF, birthDate: '1990-05-10', ...body,
    });
    return f.rows('memberSiteLinkRequest').at(-1)!;
  };
  return { f, who, ask, records, mail, team: new SiteLinkRequestsService(f.prisma, audit, timeline, notifier) };
}
const IN_PERSON = { verifiedBy: 'IN_PERSON' as const };

test('aprovar: liga, preenche só o que está vazio, apaga o declarado, registra e avisa', run(async () => {
  const s = setup();
  const m = addMember(s.f, { cpf: null, birthDate: null, email: null });
  const r = await s.ask();
  await s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON, note: 'RG conferido' });
  assert.deepEqual([m.legacyUserId, m.cpf, m.email, m.birthDate.getTime()], [USER, CPF, 'conta@exemplo.org', day('1990-05-10').getTime()]);
  assert.deepEqual([r.status, r.memberId, r.verifiedBy, r.decidedById, r.declaredCpf, r.accountEmail], ['APPROVED', m.id, 'IN_PERSON', ADMIN.id, null, null]);
  assert.equal(s.f.rows('memberTimelineEvent')[0].createdByName, 'Secretaria');
  assert.doesNotMatch(JSON.stringify(s.records), new RegExp(CPF));
  await flush();
  assert.deepEqual(s.mail.sent.map((x) => x.to), ['conta@exemplo.org']);
  assert.equal((await s.who()).state, 'READY');
}));

test('aprovar com e-mail diferente na ficha: mantém o da ficha e avisa os dois', run(async () => {
  const s = setup();
  const m = addMember(s.f, { email: 'ficha@exemplo.org' });
  const r = await s.ask();
  await s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON });
  assert.equal(m.email, 'ficha@exemplo.org');
  await flush();
  assert.deepEqual(s.mail.sent.map((x) => x.to).sort(), ['conta@exemplo.org', 'ficha@exemplo.org']);
}));

test('aprovação bloqueada: nada muda e o pedido segue pendente', run(async () => {
  for (const [code, over] of [
    ['CPF_DIFFERENT', { cpf: CPF2 }],
    ['BIRTH_DIFFERENT', { birthDate: day('1990-05-11') }],
    ['MINOR', { birthDate: day('2020-01-01') }],
    ['ALREADY_LINKED', { legacyUserId: USER2 }],
    ['ARCHIVED', { archivedAt: new Date() }],
    ['DECEASED', { status: 'DECEASED' }],
  ] as [string, Row][]) {
    const s = setup();
    const m = addMember(s.f, over);
    const r = await s.ask();
    const got = await failure(() => s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON }));
    assert.deepEqual([got.status, got.code], [409, code]);
    assert.equal(m.legacyUserId, over.legacyUserId ?? null);
    assert.equal(r.status, 'PENDING');
    assert.equal(r.declaredCpf, CPF);
  }
}));

test('ficha sem CPF quando o CPF declarado já está em outra: 409 CPF_IN_USE', run(async () => {
  const s = setup();
  addMember(s.f);
  const m = addMember(s.f, { cpf: null, fullName: 'Ana Dois' });
  const r = await s.ask();
  assert.equal((await failure(() => s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON }))).code, 'CPF_IN_USE');
  assert.equal(m.legacyUserId, null);
}));

test('pedido e ficha de outra igreja: 404', run(async () => {
  const s = setup();
  const r = await s.ask();
  const m = addMember(s.f, { tenantId: OTHER_TENANT.id });
  assert.equal((await failure(() => s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON }))).status, 404);
  assert.equal((await failure(() => s.team.approve(OTHER_TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON }))).status, 404);
  assert.equal((await failure(() => s.team.detail(OTHER_TENANT.id, r.id))).status, 404);
  assert.equal((await s.team.list(OTHER_TENANT.id, { page: 1, limit: 20 })).total, 0);
}));

test('duas pessoas decidindo: só uma decisão vale', run(async () => {
  const s = setup();
  const m = addMember(s.f);
  const r = await s.ask();
  const out = await Promise.allSettled([
    s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, ...IN_PERSON }),
    s.team.reject(TENANT.id, ADMIN, r.id, { reason: 'não confere' }),
  ]);
  assert.deepEqual(out.map((o) => o.status).sort(), ['fulfilled', 'rejected']);
  const lost = out.find((o) => o.status === 'rejected') as PromiseRejectedResult;
  assert.equal(errorInfo(lost.reason).code, 'ALREADY_DECIDED');
  assert.equal(r.status === 'APPROVED', m.legacyUserId === USER);
}));

test('dois pedidos para a mesma ficha: só um é aprovado', run(async () => {
  const s = setup();
  const m = addMember(s.f);
  const [a, b] = [await s.ask(), await s.ask(USER2)];
  await s.team.approve(TENANT.id, ADMIN, a.id, { memberId: m.id, ...IN_PERSON });
  assert.equal((await failure(() => s.team.approve(TENANT.id, ADMIN, b.id, { memberId: m.id, ...IN_PERSON }))).code, 'ALREADY_LINKED');
  assert.equal(m.legacyUserId, USER);
}));

test('conferir por telefone: só com telefone que a igreja já tinha', run(async () => {
  const cases: [string, Row, (f: ReturnType<typeof fakeDb>, m: Row) => void, boolean][] = [
    ['telefone da ficha', { phone: '27900000000' }, () => {}, true],
    ['ficha sem telefone', {}, () => {}, false],
    ['ficha criada de um pagador', { phone: '27900000000' }, (f, m) =>
      void f.add('auditLog', { tenantId: TENANT.id, module: 'members', entityType: 'FinancialPayerProfile', entityId: 'p', action: 'UPDATE', meta: { memberId: m.id, createdFromPayer: true } }), false],
    ['pagador ligado a ficha que já existia', { phone: '27900000000' }, (f, m) =>
      void f.add('auditLog', { tenantId: TENANT.id, module: 'members', entityType: 'FinancialPayerProfile', entityId: 'p', action: 'UPDATE', meta: { memberId: m.id, createdFromPayer: false } }), true],
    ['juntada com ficha criada de um pagador', { phone: '27900000000' }, (f, m) => {
      f.add('memberTimelineEvent', { tenantId: TENANT.id, memberId: m.id, kind: 'MERGED', title: 'x', occurredAt: new Date(), meta: { mergedFrom: 'antiga' } });
      f.add('auditLog', { tenantId: TENANT.id, module: 'members', entityType: 'FinancialPayerProfile', entityId: 'p', action: 'UPDATE', meta: { memberId: 'antiga', createdFromPayer: true } });
    }, false],
    ['telefone trocado pelo site', { phone: '27900000000' }, (f, m) =>
      void f.add('memberTimelineEvent', { tenantId: TENANT.id, memberId: m.id, kind: 'SITE_CONTACT', title: 'x', occurredAt: new Date(), meta: { phone: true } }), false],
  ];
  for (const [name, over, prepare, allowed] of cases) {
    const s = setup();
    const m = addMember(s.f, over);
    prepare(s.f, m);
    const r = await s.ask();
    assert.equal((await s.team.detail(TENANT.id, r.id)).candidates[0].phoneCheckAllowed, allowed, name);
    const call = () => s.team.approve(TENANT.id, ADMIN, r.id, { memberId: m.id, verifiedBy: 'PHONE' });
    if (allowed) await call();
    else assert.deepEqual([(await failure(call)).status, m.legacyUserId], [422, null], name);
  }
}));

test('detalhe: candidatas com motivo e comparação, sem ficha de outra igreja nem curinga no e-mail', run(async () => {
  const s = setup();
  const byCpf = addMember(s.f, { fullName: 'Outra Pessoa', birthDate: null });
  const byEmail = addMember(s.f, { cpf: CPF2, email: 'CONTA@exemplo.org', birthDate: day('1980-01-01') });
  const byName = addMember(s.f, { cpf: null, fullName: 'ANA  de Têste', email: null });
  addMember(s.f, { tenantId: OTHER_TENANT.id });
  addMember(s.f, { cpf: null, email: 'contaXexemplo.org', birthDate: null });
  const r = await s.ask();
  const d = await s.team.detail(TENANT.id, r.id);
  assert.deepEqual(d.declared, { fullName: 'Ana de Teste', cpf: CPF, birthDate: '1990-05-10', accountEmail: 'conta@exemplo.org' });
  assert.deepEqual(new Map(d.candidates.map((c) => [c.member.id, c.reasons])), new Map([
    [byCpf.id, ['CPF']], [byEmail.id, ['EMAIL']], [byName.id, ['NAME_BIRTH']],
  ]));
  const get = (id: string) => d.candidates.find((c) => c.member.id === id)!;
  assert.deepEqual(get(byCpf.id).compare, { name: 'DIFFERENT', cpf: 'EQUAL', birthDate: 'EMPTY', email: 'DIFFERENT' });
  assert.deepEqual(get(byEmail.id).blockers.map((b) => b.code), ['CPF_DIFFERENT', 'BIRTH_DIFFERENT']);
  assert.deepEqual(get(byName.id).blockers.map((b) => b.code), ['CPF_IN_USE']);
  const extra = addMember(s.f, { cpf: null, email: null, birthDate: null, fullName: 'Zeca' });
  const chosen = (await s.team.detail(TENANT.id, r.id, extra.id)).candidates.at(-1)!;
  assert.deepEqual([chosen.member.id, chosen.reasons], [extra.id, ['CHOSEN']]);
  assert.doesNotMatch(JSON.stringify(d), new RegExp(USER));
}));

test('recusar: guarda o motivo só para a equipe e a pessoa recebe texto neutro', run(async () => {
  const s = setup();
  const r = await s.ask();
  await s.team.reject(TENANT.id, ADMIN, r.id, { reason: 'CPF de outra pessoa' });
  assert.deepEqual([r.status, r.decisionNote, r.declaredCpf, r.declaredName], ['REJECTED', 'CPF de outra pessoa', null, null]);
  await flush();
  assert.equal(s.mail.sent.length, 1);
  assert.doesNotMatch(JSON.stringify(s.mail.sent), /outra pessoa/);
  assert.equal((await failure(() => s.team.reject(TENANT.id, ADMIN, r.id, { reason: 'x' }))).status, 409);
}));

test('desligar: corta o acesso na chamada seguinte, cancela correções e registra o motivo', run(async () => {
  const s = setup();
  const m = addMember(s.f, { legacyUserId: USER, siteLinkedAt: new Date() });
  const c = s.f.add('memberChangeRequest', { tenantId: TENANT.id, memberId: m.id, field: 'fullName', previousValue: 'a', requestedValue: 'b' });
  assert.equal((await failure(() => s.team.unlink(OTHER_TENANT.id, ADMIN, m.id, 'x'))).status, 404);
  await s.team.unlink(TENANT.id, ADMIN, m.id, 'Pedido da pessoa');
  assert.deepEqual([m.legacyUserId, m.siteLinkedAt], [null, null]);
  assert.deepEqual([c.status, c.previousValue, c.requestedValue], ['CANCELED', null, null]);
  assert.equal((await s.who()).state, 'NO_PROFILE');
  assert.equal(s.f.rows('memberTimelineEvent')[0].description, 'Pedido da pessoa');
  assert.equal((await failure(() => s.team.unlink(TENANT.id, ADMIN, m.id, 'x'))).status, 409);
}));
