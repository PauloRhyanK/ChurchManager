import assert from 'node:assert/strict';
import test from 'node:test';
import { InternalServerErrorException } from '@nestjs/common';
import { LedgerTithesService } from '../../ledger/tithes/ledger-tithes.service';
import { MembersConsentsService } from '../members-consents.service';
import { MembersSettingsService } from '../members-settings.service';
import { MembersTimelineService } from '../members-timeline.service';
import { requireReady } from './site-identity';
import { SiteIdentityService } from './site-identity.service';
import { SiteConsentsService } from './site-consents.service';
import { SiteContributionsService } from './site-contributions.service';
import { SiteRegistrationsService } from './site-registrations.service';
import { addMember, CPF2, day, failure, fakeAudit, fakeDb, OTHER_TENANT, type Row, TENANT, USER, USER2 } from './testing';

function setup(over: Row = {}) {
  const f = fakeDb();
  const { audit, records } = fakeAudit();
  const timeline = new MembersTimelineService(f.prisma, audit);
  const deleted: string[] = [];
  const storage = { fail: false, deletePrivateObject: async (k: string) => {
    if (storage.fail) throw new InternalServerErrorException('fora');
    deleted.push(k);
  } };
  const settings = new MembersSettingsService(f.prisma, audit);
  const consents = new MembersConsentsService(f.prisma, audit, storage as never, timeline, settings);
  const cfg: Row = { titheCategoryId: null, offeringCategoryId: null, cotasCategoryId: null, eventsCategoryId: null };
  const tithes = new LedgerTithesService(f.prisma, {} as never, { get: async () => cfg } as never);
  const m = addMember(f, { legacyUserId: USER, ...over });
  const other = addMember(f, { cpf: CPF2, legacyUserId: USER2, email: 'bia@exemplo.org', fullName: 'Bia de Teste' });
  const identity = new SiteIdentityService(f.prisma);
  const raw = (userId = USER, email = 'ana@exemplo.org', emailVerified = true) => identity.resolve(TENANT, { userId, email, emailVerified });
  return {
    f, m, other, cfg, records, deleted, storage, tithes, raw, who: async (u = USER) => requireReady(await raw(u)),
    consents: new SiteConsentsService(f.prisma, consents, settings), base: consents,
    contributions: new SiteContributionsService(tithes), registrations: new SiteRegistrationsService(f.prisma),
  };
}

// ---------- consentimentos ----------

test('consentimentos: cinco finalidades, nada marcado, e o que se pode fazer em cada uma', async () => {
  const s = setup();
  const { items } = await s.consents.list(await s.who());
  assert.deepEqual(items.map((i) => [i.purpose, i.status, i.canGrant, i.canRevoke]), [
    ['REGISTRATION', 'NONE', false, false], ['COMMUNICATION', 'NONE', true, false], ['IMAGE', 'NONE', true, false], ['BIOMETRICS', 'NONE', false, false],
    ['PHOTO_SEARCH', 'NONE', false, false],
  ]);
});

test('dar consentimento: SELF_SERVICE, sem usuário do painel; versão antiga e repetido respondem 409', async () => {
  const s = setup();
  assert.equal((await failure(async () => s.consents.grant(await s.who(), { purpose: 'IMAGE', termVersion: '0' }))).code, 'TERM_CHANGED');
  const { id } = await s.consents.grant(await s.who(), { purpose: 'IMAGE', termVersion: '1' });
  const [c] = s.f.rows('memberConsent');
  assert.deepEqual([c.id, c.method, c.collectedById, c.collectedBy, c.termVersion], [id, 'SELF_SERVICE', null, 'Membro, pelo site', '1']);
  assert.equal((await failure(async () => s.consents.grant(await s.who(), { purpose: 'IMAGE', termVersion: '1' }))).code, 'ALREADY_GRANTED');
  for (const purpose of ['BIOMETRICS', 'REGISTRATION', 'PHOTO_SEARCH'] as const)
    assert.equal((await failure(async () => s.consents.grant(await s.who(), { purpose, termVersion: '1' }))).code, 'NOT_ALLOWED');
  assert.equal(s.records.at(-1)!.actor?.name, 'Membro, pelo site');
});

const consent = (s: ReturnType<typeof setup>, memberId: string, purpose: string) =>
  s.f.add('memberConsent', { tenantId: TENANT.id, memberId, purpose, termVersion: '1', termText: 't', method: 'IN_PERSON', grantedAt: new Date() });

test('retirar: só o próprio, uma vez, e nunca o do cadastro', async () => {
  const s = setup();
  const mine = consent(s, s.m.id, 'COMMUNICATION');
  const theirs = consent(s, s.other.id, 'COMMUNICATION');
  const reg = consent(s, s.m.id, 'REGISTRATION');
  const revoke = async (id: string) => s.consents.revoke(await s.who(), id, null);
  assert.equal((await failure(() => revoke(theirs.id))).status, 404);
  assert.equal((await failure(() => revoke(reg.id))).code, 'NOT_ALLOWED');
  assert.deepEqual(await revoke(mine.id), { id: mine.id, revoked: true });
  assert.equal((await failure(() => revoke(mine.id))).code, 'ALREADY_REVOKED');
  assert.deepEqual([theirs.revokedAt, reg.revokedAt], [null, null]);
});

test('retirar biometria apaga o rosto; se o arquivo não sair, nada é gravado e responde 503', async () => {
  const s = setup();
  const c = consent(s, s.m.id, 'BIOMETRICS');
  const p = s.f.add('memberFaceProfile', { tenantId: TENANT.id, memberId: s.m.id, consentId: c.id });
  s.f.add('memberFaceSample', { tenantId: TENANT.id, faceProfileId: p.id, photoKey: 'k1', embeddingEnc: 'x' });
  s.storage.fail = true;
  const got = await failure(async () => s.consents.revoke(await s.who(), c.id, null));
  assert.deepEqual([got.status, got.code, c.revokedAt], [503, 'NOT_COMPLETED', null]);
  assert.equal(s.f.rows('memberFaceProfile').length, 1);
  s.storage.fail = false;
  await s.consents.revoke(await s.who(), c.id, null);
  assert.deepEqual([s.deleted, s.f.rows('memberFaceProfile').length], [['k1'], 0]);
});

test('menor não vê nem muda consentimento e contribuição', async () => {
  const s = setup({ birthDate: day('2020-01-01') });
  const who = await s.who();
  for (const call of [
    () => s.consents.list(who),
    () => s.consents.grant(who, { purpose: 'IMAGE', termVersion: '1' }),
    () => s.consents.revoke(who, USER, null),
    () => s.contributions.list(who, { page: 1, pageSize: 20 }),
    () => s.contributions.statement(who, 2026),
  ]) assert.equal((await failure(call)).code, 'MINOR');
});

// ---------- contribuições ----------

function ledger(s: ReturnType<typeof setup>) {
  const cat = (id: string, systemKey: string | null, name: string, parentId: string | null = null, tenantId = TENANT.id) =>
    s.f.add('ledgerCategory', { id, tenantId, systemKey, name, parentId, kind: 'INCOME' });
  cat('tithe', 'income.tithes', 'Dízimos');
  cat('offer', 'income.offerings', 'Ofertas');
  cat('offer2', null, 'Ofertas especiais', 'offer');
  cat('mission', 'income.missions', 'Missões');
  cat('camp', 'income.campaigns', 'Campanhas');
  cat('don', 'income.donations', 'Doações');
  cat('event', 'income.events', 'Eventos');
  cat('store', 'income.store', 'Cantina');
  cat('cota', null, 'Cotas');
  s.f.add('ledgerAccount', { id: 'acc', tenantId: TENANT.id, name: 'Banco secreto' });
  s.cfg.cotasCategoryId = 'cota';
  let n = 0;
  return (over: Row = {}) =>
    s.f.add('ledgerEntry', {
      tenantId: TENANT.id, memberId: s.m.id, kind: 'INCOME', status: 'PAID', source: 'MANUAL', categoryId: 'tithe', accountId: 'acc',
      amountCents: 100, competenceDate: day('2026-03-01'), description: 'texto livre', notes: 'nota', sourceRef: `ref${n++}`, ...over,
    });
}
const Q = { year: 2026, page: 1, pageSize: 20 };

test('contribuições: entram dízimo, oferta, subcategoria, missão, campanha, doação e cota', async () => {
  const s = setup();
  const e = ledger(s);
  for (const categoryId of ['tithe', 'offer', 'offer2', 'mission', 'camp', 'don', 'cota']) e({ categoryId });
  for (const over of [
    { categoryId: 'event' }, { categoryId: 'store' }, { categoryId: null }, { source: 'EVENT' }, { status: 'OPEN' }, { status: 'CANCELED' },
    { kind: 'EXPENSE' }, { memberId: s.other.id }, { memberId: null }, { tenantId: OTHER_TENANT.id },
  ]) e(over);
  const out = await s.contributions.list(await s.who(), Q);
  assert.deepEqual([out.total, out.totalCents, out.byCategory.length, out.years], [7, 700, 7, [2026]]);
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['amountCents', 'categoryName', 'date', 'id', 'paymentMethod']);
  assert.doesNotMatch(JSON.stringify(out), /texto livre|secreto|nota/);
});

test('Asaas: conta o que veio do pagador ligado, sem repetir e sem o que é de outra pessoa', async () => {
  const s = setup();
  const e = ledger(s);
  const payer = s.f.add('financialPayerProfile', { tenantId: TENANT.id, cpf: '1', name: 'x', email: 'x', memberId: s.m.id });
  const stranger = s.f.add('financialPayerProfile', { tenantId: TENANT.id, cpf: '2', name: 'y', email: 'ana@exemplo.org', memberId: null });
  const pay = (id: string, payerProfileId: string) => {
    for (const type of ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'])
      s.f.add('financialTransaction', { tenantId: TENANT.id, payerProfileId, asaasPaymentId: id, type, amountCents: 100, status: 'RECEIVED' });
  };
  pay('p1', payer.id); pay('p2', payer.id); pay('p3', stranger.id); pay('p4', payer.id);
  const asaas = { source: 'ASAAS', categoryId: 'don' };
  e({ ...asaas, sourceRef: 'p1', memberId: null });
  e({ ...asaas, sourceRef: 'p2' });
  e({ ...asaas, sourceRef: 'p3', memberId: null });
  e({ ...asaas, sourceRef: 'p4', memberId: s.other.id });
  e({ source: 'MANUAL', sourceRef: 'p1', memberId: null });
  const out = await s.contributions.list(await s.who(), Q);
  assert.deepEqual([out.total, out.totalCents], [2, 200]);
  assert.equal((await s.contributions.list(await s.who(USER2), Q)).total, 1);
});

test('estorno lançado como despesa tira a contribuição; estorno cancelado não tira', async () => {
  const s = setup();
  const e = ledger(s);
  e({ source: 'ASAAS', sourceRef: 'a' });
  e({ source: 'ASAAS', sourceRef: 'a:refund', kind: 'EXPENSE' });
  e({ source: 'ASAAS', sourceRef: 'b' });
  e({ source: 'ASAAS', sourceRef: 'b:refund', kind: 'EXPENSE', status: 'CANCELED' });
  const out = await s.contributions.list(await s.who(), Q);
  assert.deepEqual([out.total, out.totalCents], [1, 100]);
});

test('ano pela competência, anos do mais novo ao mais antigo, paginação e totais do ano inteiro', async () => {
  const s = setup();
  const e = ledger(s);
  e({ competenceDate: day('2024-12-31') });
  e({ competenceDate: day('2025-01-01') });
  for (let i = 1; i <= 3; i++) e({ competenceDate: day(`2026-0${i}-10`), amountCents: i });
  const out = await s.contributions.list(await s.who(), { year: 2026, page: 2, pageSize: 2 });
  assert.deepEqual([out.years, out.total, out.totalCents, out.page, out.pageSize], [[2026, 2025, 2024], 3, 6, 2, 2]);
  assert.deepEqual(out.items.map((i) => i.date), ['2026-01-10']);
  assert.equal((await s.contributions.list(await s.who(), { ...Q, year: 2020 })).total, 0);
});

test('informe: mesmos totais do painel, 12 meses, sem os lançamentos; ano vazio é zero', async () => {
  const s = setup();
  const e = ledger(s);
  e({ competenceDate: day('2025-02-10'), amountCents: 500 });
  e({ competenceDate: day('2025-02-20'), amountCents: 700, categoryId: 'offer' });
  e({ competenceDate: day('2025-03-20'), categoryId: 'mission' });
  const panel = await s.tithes.statement(TENANT.id, s.m.id, 2025);
  const out = await s.contributions.statement(await s.who(), 2025);
  assert.deepEqual([out.totalCents, out.byCategory], [panel.totalCents, panel.byCategory]);
  assert.equal(out.totalCents, 1200);
  assert.deepEqual([out.months.length, out.months[1], out.months[2].totalCents], [12, { month: 2, totalCents: 1200 }, 0]);
  assert.deepEqual(Object.keys(out).sort(), ['byCategory', 'church', 'cpfMasked', 'issuedAt', 'memberName', 'months', 'totalCents', 'year']);
  assert.equal((await s.contributions.statement(await s.who(), 2020)).totalCents, 0);
});

// ---------- inscrições ----------

function events(s: ReturnType<typeof setup>) {
  const event = (id: string, date: string, tenantId = TENANT.id) =>
    s.f.add('event', { id, tenantId, title: `Evento ${id}`, date: day(date), timeStart: new Date('1970-01-01T19:30:00Z'), location: null });
  event('fut', '2999-01-01'); event('fut2', '2999-02-01'); event('old', '2020-01-01');
  const reg = (over: Row) => s.f.add('eventRegistration', { tenantId: TENANT.id, eventId: 'fut', name: 'Ana', email: 'ana@exemplo.org', ...over });
  const ticket = (memberId: string | null, over: Row = {}) => {
    const payer = s.f.add('financialPayerProfile', { tenantId: TENANT.id, cpf: String(Math.random()), name: 'x', email: 'ana@exemplo.org', memberId });
    const order = s.f.add('eventOrder', { tenantId: TENANT.id, eventId: 'fut2', payerProfileId: payer.id, totalCents: 1, status: 'CONFIRMED' });
    return s.f.add('eventTicket', { tenantId: TENANT.id, orderId: order.id, ticketTypeId: 't', publicCode: String(Math.random()), holderName: 'Ana', ...over });
  };
  return { reg, ticket };
}
const UP = { period: 'upcoming' as const, page: 1, pageSize: 20 };

test('inscrições: pelo e-mail confirmado e, com ficha, também pela ficha, sem repetir', async () => {
  const s = setup();
  const { reg, ticket } = events(s);
  reg({ email: 'ANA@exemplo.org', memberId: s.m.id });
  reg({ email: 'outro@exemplo.org', memberId: s.m.id });
  reg({ email: 'bia@exemplo.org' });
  reg({ email: 'bia@exemplo.org', userId: USER });
  reg({ tenantId: OTHER_TENANT.id });
  reg({ eventId: 'old' });
  const ok = ticket(s.m.id);
  ticket(null); ticket(s.other.id);
  const out = await s.registrations.list(await s.raw(), UP);
  assert.deepEqual([out.total, out.items.map((i) => i.kind)], [3, ['REGISTRATION', 'REGISTRATION', 'TICKET']]);
  assert.deepEqual([out.items[2].ticketCode, out.items[0].eventTimeStart, out.items[0].ticketCode], [ok.publicCode, '19:30', null]);
  assert.equal((await s.registrations.list(await s.raw(), { ...UP, period: 'past' })).total, 1);
});

test('sem ficha: só as inscrições do e-mail, nunca ingressos; sem e-mail confirmado: 403', async () => {
  const s = setup({ legacyUserId: null });
  const { reg, ticket } = events(s);
  reg({}); reg({ email: 'outro@exemplo.org', memberId: s.m.id }); ticket(s.m.id);
  assert.equal((await s.registrations.list(await s.raw(), UP)).total, 1);
  assert.equal((await failure(async () => s.registrations.list(await s.raw(USER, 'ana@exemplo.org', false), UP))).state, 'EMAIL_NOT_VERIFIED');
});

test('e-mail com curinga de busca não alcança inscrição de outra pessoa', async () => {
  const s = setup({ legacyUserId: null });
  const { reg } = events(s);
  reg({ email: 'ana@exemplo.org' });
  for (const email of ['%@exemplo.org', '___@exemplo.org', 'an_@exemplo.org'])
    assert.equal((await s.registrations.list(await s.raw(USER, email), UP)).total, 0, email);
});

test('situação do ingresso: usado, cancelado e estornado não levam código', async () => {
  const s = setup();
  const { ticket } = events(s);
  ticket(s.m.id, { checkedInAt: new Date() }); ticket(s.m.id, { status: 'USED' }); ticket(s.m.id, { status: 'CANCELLED' }); ticket(s.m.id, { status: 'REFUNDED' });
  const { items } = await s.registrations.list(await s.raw(), UP);
  assert.deepEqual(items.map((i) => i.status).sort(), ['CANCELLED', 'REFUNDED', 'USED', 'USED']);
  assert.ok(items.every((i) => i.ticketCode === null));
});

test('retirar com dois vigentes da mesma finalidade (fichas juntadas) retira os dois, e só daquela finalidade', async () => {
  const s = setup();
  const [a, b] = [consent(s, s.m.id, 'IMAGE'), consent(s, s.m.id, 'IMAGE')];
  const keep = [consent(s, s.m.id, 'COMMUNICATION'), consent(s, s.other.id, 'IMAGE')];
  await s.consents.revoke(await s.who(), a.id, null);
  assert.ok(a.revokedAt && b.revokedAt);
  assert.deepEqual(keep.map((c) => c.revokedAt), [null, null]);
});
