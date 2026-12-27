import assert from 'node:assert/strict';
import test from 'node:test';
import type { Tenant } from '@prisma/client';
import { MembersTimelineService } from '../members-timeline.service';
import { SiteIdentityService } from './site-identity.service';
import { SiteLinkService } from './site-link.service';
import { SiteNotifier } from './site-notifier';
import {
  addMember, CPF, CPF2, day, failure, fakeAudit, fakeDb, fakeMailer, flush, OTHER_TENANT, type Row, SECRET, TENANT, USER, USER2, withEnv,
} from './testing';

const BODY = { fullName: 'Ana de Teste', cpf: CPF, birthDate: '1990-05-10' };

function setup() {
  const f = fakeDb();
  const { audit, records } = fakeAudit();
  const mail = fakeMailer();
  const identity = new SiteIdentityService(f.prisma);
  const svc = new SiteLinkService(f.prisma, audit, new MembersTimelineService(f.prisma, audit), new SiteNotifier(mail.mailer));
  const who = (userId = USER, email = 'ana@exemplo.org', tenant: Tenant = TENANT, emailVerified = true) =>
    identity.resolve(tenant, { userId, email, emailVerified });
  const ask = async (body: Row = {}, userId = USER, email = 'ana@exemplo.org', tenant: Tenant = TENANT) =>
    svc.request(await who(userId, email, tenant), { ...BODY, ...body } as never);
  return { f, svc, who, ask, records, mail, requests: () => f.rows('memberSiteLinkRequest') };
}
const on = <T>(run: () => Promise<T>) => withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET, MEMBER_AREA_AUTO_LINK: 'true' }, run);
const off = <T>(value: string | undefined, run: () => Promise<T>) =>
  withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET, MEMBER_AREA_AUTO_LINK: value }, run);

test('CPF, e-mail confirmado e nascimento iguais: liga na hora, registra e avisa', () =>
  on(async () => {
    const s = setup();
    const m = addMember(s.f, { email: 'ANA@exemplo.org' });
    assert.deepEqual(await s.ask(), { status: 'LINKED' });
    assert.equal(m.legacyUserId, USER);
    assert.ok(m.siteLinkedAt instanceof Date);
    const [r] = s.requests();
    assert.deepEqual([r.status, r.automatic, r.memberId], ['APPROVED', true, m.id]);
    assert.deepEqual([r.declaredName, r.declaredCpf, r.declaredBirth, r.accountEmail], [null, null, null, null]);
    assert.equal(s.f.rows('memberTimelineEvent')[0].createdByName, 'Membro, pelo site');
    assert.equal(s.records[0].actor?.name, 'Membro, pelo site');
    await flush();
    assert.deepEqual(s.mail.sent.map((x) => x.to), ['ana@exemplo.org']);
    assert.doesNotMatch(JSON.stringify(s.mail.sent) + JSON.stringify(s.records), new RegExp(CPF));
    assert.equal((await s.who()).state, 'READY');
  }));

test('nome diferente não impede, mas fica marcado no registro', () =>
  on(async () => {
    const s = setup();
    addMember(s.f);
    assert.deepEqual(await s.ask({ fullName: 'Outro Nome' }), { status: 'LINKED' });
    assert.equal((s.records[0].meta as Row).nameDiffers, true);
    assert.doesNotMatch(JSON.stringify([s.records, s.f.rows('memberTimelineEvent')]), /Outro Nome/);
  }));

test('qualquer diferença vira pedido, sempre com a mesma resposta e sem dizer o motivo', () =>
  on(async () => {
    const cases: [string, Row | null, Row?][] = [
      ['CPF que não existe', null],
      ['CPF de ficha com outro e-mail', { email: 'outra@exemplo.org' }],
      ['ficha sem e-mail', { email: null }],
      ['nascimento diferente', { birthDate: day('1990-05-11') }],
      ['ficha sem nascimento', { birthDate: null }],
      ['ficha de menor', { birthDate: day('2020-01-01') }],
      ['ficha ligada a outra conta', { legacyUserId: USER2 }],
      ['ficha arquivada', { archivedAt: new Date() }],
      ['falecido', { status: 'DECEASED' }],
      ['ficha de outra igreja', { tenantId: OTHER_TENANT.id }],
    ];
    for (const [name, over] of cases) {
      const s = setup();
      const m = over && addMember(s.f, over);
      assert.deepEqual(await s.ask(), { status: 'PENDING' }, name);
      if (m) assert.equal(m.legacyUserId, over.legacyUserId ?? null, name);
      const [r] = s.requests();
      assert.deepEqual([r.status, r.automatic, r.memberId, r.declaredCpf], ['PENDING', false, null, CPF], name);
      assert.equal(s.mail.sent.length, 0, name);
      assert.deepEqual(await s.svc.me(await s.who()), {
        state: 'NO_PROFILE',
        link: { status: 'PENDING', requestedAt: r.createdAt.toISOString() },
        member: null,
      });
    }
  }));

test('as consultas são as mesmas com e sem ficha para o CPF', () =>
  on(async () => {
    const trace = async (over: Row | null) => {
      const s = setup();
      if (over) addMember(s.f, over);
      const calls: string[] = [];
      const who = await s.who();
      for (const model of ['member', 'memberSiteLinkRequest', 'auditLog', 'memberTimelineEvent'])
        for (const [k, fn] of Object.entries(s.f.db[model]))
          s.f.db[model][k] = (...a: unknown[]) => (calls.push(`${model}.${k}`), (fn as (...x: unknown[]) => unknown)(...a));
      await s.svc.request(who, BODY);
      return calls;
    };
    assert.deepEqual(await trace(null), await trace({ email: 'outra@exemplo.org' }));
  }));

test('MEMBER_AREA_AUTO_LINK ausente ou diferente de "true": tudo para a equipe', async () => {
  for (const value of [undefined, '', 'false', '1', 'TRUE'])
    await off(value, async () => {
      const s = setup();
      const m = addMember(s.f);
      assert.deepEqual(await s.ask(), { status: 'PENDING' });
      assert.equal(m.legacyUserId, null);
    });
});

test('menor de 18 anos: 422 MINOR, sem gravar nada; no dia do aniversário já pode', () =>
  on(async () => {
    const s = setup();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const birthday = `${Number(today.slice(0, 4)) - 18}${today.slice(4)}`.replace(/-02-29$/, '-02-28');
    const next = new Date(day(birthday).getTime() + 86_400_000).toISOString().slice(0, 10);
    assert.deepEqual(await failure(() => s.ask({ birthDate: next })), { status: 422, code: 'MINOR', state: undefined });
    assert.equal(s.requests().length, 0);
    assert.deepEqual(await s.ask({ birthDate: birthday }), { status: 'PENDING' });
  }));

test('data impossível, futura ou antes de 1900: 400', () =>
  on(async () => {
    const s = setup();
    for (const birthDate of ['2001-02-30', '2999-01-01', '1899-12-31'])
      assert.equal((await failure(() => s.ask({ birthDate }))).status, 400, birthDate);
  }));

test('e-mail não confirmado: 403; conta já ligada: 409; pedido pendente: 409', () =>
  on(async () => {
    const s = setup();
    assert.equal((await failure(async () => s.svc.request(await s.who(USER, 'a@exemplo.org', TENANT, false), BODY))).state, 'EMAIL_NOT_VERIFIED');
    await s.ask();
    assert.equal((await failure(() => s.ask())).code, 'REQUEST_PENDING');
    addMember(s.f, { legacyUserId: USER2 });
    assert.equal((await failure(() => s.ask({}, USER2))).code, 'ALREADY_LINKED');
  }));

test('duas contas ao mesmo tempo: só uma fica com a ficha', () =>
  on(async () => {
    const s = setup();
    const m = addMember(s.f);
    const out = await Promise.all([s.ask(), s.ask({}, USER2)]);
    assert.deepEqual(out.map((o) => o.status).sort(), ['LINKED', 'PENDING']);
    assert.ok([USER, USER2].includes(m.legacyUserId));
  }));

test('conta que a equipe já desligou não volta sozinha', () =>
  on(async () => {
    const s = setup();
    const m = addMember(s.f);
    await s.ask();
    m.legacyUserId = null;
    assert.deepEqual(await s.ask(), { status: 'PENDING' });
  }));

test('limite por conta: 3 em 24 horas e 10 em 30 dias, contando os cancelados', () =>
  on(async () => {
    const s = setup();
    for (let i = 0; i < 3; i++) {
      await s.ask();
      await s.svc.cancel(await s.who());
    }
    assert.equal((await failure(() => s.ask())).status, 429);
    assert.equal(s.requests().length, 3);
    for (const r of s.requests()) r.createdAt = new Date(Date.now() - 2 * 86_400_000);
    await s.ask();
    await s.svc.cancel(await s.who());
    for (let i = 0; i < 6; i++) s.f.add('memberSiteLinkRequest', { ...s.requests()[0], id: `x${i}` });
    assert.equal(s.requests().length, 10);
    assert.equal((await failure(() => s.ask())).status, 429);
    assert.deepEqual(await s.ask({}, USER2), { status: 'PENDING' }, 'outra conta não é afetada');
  }));

test('5 pedidos do mesmo CPF em 30 dias: o sexto não tenta o automático e responde igual', () =>
  on(async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) await s.ask({}, `dddddddd-dddd-4ddd-8ddd-ddddddddddd${i}`, `p${i}@exemplo.org`);
    const m = addMember(s.f);
    assert.deepEqual(await s.ask(), { status: 'PENDING' });
    assert.equal(m.legacyUserId, null);
    assert.equal(s.requests()[5].tooManyAttempts, true);
    assert.equal(s.requests()[4].tooManyAttempts, false);
    addMember(s.f, { cpf: CPF2, email: 'bia@exemplo.org' });
    assert.deepEqual(await s.ask({ cpf: CPF2 }, USER2, 'bia@exemplo.org'), { status: 'LINKED' }, 'outro CPF segue');
  }));

test('cancelar: apaga o declarado e só alcança o pedido da própria conta e igreja', () =>
  on(async () => {
    const s = setup();
    await s.ask();
    assert.equal((await failure(async () => s.svc.cancel(await s.who(USER2)))).status, 404);
    assert.equal((await failure(async () => s.svc.cancel(await s.who(USER, 'ana@exemplo.org', OTHER_TENANT)))).status, 404);
    await s.svc.cancel(await s.who());
    const [r] = s.requests();
    assert.deepEqual([r.status, r.declaredName, r.declaredCpf, r.declaredBirth, r.accountEmail], ['CANCELED', null, null, null, null]);
    assert.equal(r.cpfHash.length, 64);
    assert.equal((await s.svc.me(await s.who())).link.status, 'NONE');
  }));

test('GET me: sem e-mail confirmado não diz nada; ligada mostra nome e se pode usar o resto', () =>
  on(async () => {
    const s = setup();
    const m = addMember(s.f, { legacyUserId: USER, socialName: 'Aninha' });
    assert.deepEqual(await s.svc.me(await s.who(USER, 'a@exemplo.org', TENANT, false)), {
      state: 'EMAIL_NOT_VERIFIED', link: { status: 'NONE', requestedAt: null }, member: null,
    });
    const me = async () => (await s.svc.me(await s.who())).member;
    assert.deepEqual(await me(), { displayName: 'Aninha', selfService: 'ALLOWED' });
    m.birthDate = null;
    assert.equal((await me())?.selfService, 'BIRTH_DATE_REQUIRED');
    m.birthDate = day('2020-01-01');
    assert.equal((await me())?.selfService, 'MINOR');
    m.status = 'DECEASED';
    assert.deepEqual(await s.svc.me(await s.who()), { state: 'AMBIGUOUS_PROFILE', link: { status: 'LINKED', requestedAt: null }, member: null });
  }));

test('falha no e-mail não desfaz a ligação', () =>
  on(async () => {
    const s = setup();
    s.mail.state.fail = true;
    addMember(s.f);
    assert.deepEqual(await s.ask(), { status: 'LINKED' });
    await flush();
  }));

test('ficha nascida de um pagador não liga sozinha: o e-mail dela foi digitado por quem pagou', () =>
  on(async () => {
    for (const merged of [false, true]) {
      const s = setup();
      const m = addMember(s.f);
      if (merged) {
        s.f.add('memberTimelineEvent', { tenantId: TENANT.id, memberId: m.id, kind: 'MERGED', title: 'x', occurredAt: new Date(), meta: { mergedFrom: 'antiga' } });
      }
      s.f.add('auditLog', {
        tenantId: TENANT.id, module: 'members', entityType: 'FinancialPayerProfile', entityId: 'p', action: 'UPDATE',
        meta: { memberId: merged ? 'antiga' : m.id, createdFromPayer: true },
      });
      assert.deepEqual(await s.ask(), { status: 'PENDING' });
      assert.equal(m.legacyUserId, null);
    }
  }));
