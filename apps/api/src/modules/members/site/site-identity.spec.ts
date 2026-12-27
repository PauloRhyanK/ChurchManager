import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import type { TenantsService } from '../../tenants/tenants.service';
import { requireReady } from './site-identity';
import { SiteIdentityGuard } from './site-identity.guard';
import { SiteIdentityService } from './site-identity.service';
import { perPerson, siteUserTracker } from './site-throttle';
import { addMember, errorInfo, failure, fakeDb, OTHER_TENANT, SECRET, TENANT, USER, USER2, withEnv } from './testing';

const WHO = { userId: USER, email: ' Ana@Exemplo.org ', emailVerified: true };

test('e-mail não confirmado: nenhum dado, mesmo com a ficha já ligada, e nenhuma consulta', async () => {
  const f = fakeDb();
  addMember(f, { legacyUserId: USER });
  f.db.member.findFirst = async () => assert.fail('não pode consultar');
  const out = await new SiteIdentityService(f.prisma).resolve(TENANT, { ...WHO, emailVerified: false });
  assert.deepEqual([out.state, out.member], ['EMAIL_NOT_VERIFIED', null]);
});

test('mesmo e-mail não liga: sem o id da conta na ficha é NO_PROFILE e nada é gravado', async () => {
  const f = fakeDb();
  const m = addMember(f);
  const out = await new SiteIdentityService(f.prisma).resolve(TENANT, WHO);
  assert.deepEqual([out.state, out.member, out.email], ['NO_PROFILE', null, 'ana@exemplo.org']);
  assert.equal(m.legacyUserId, null);
});

test('ficha ativa ligada: READY, só com os campos previstos', async () => {
  const f = fakeDb();
  const m = addMember(f, { legacyUserId: USER, adminNotes: 'interno' });
  const out = await new SiteIdentityService(f.prisma).resolve(TENANT, WHO);
  assert.equal(out.state, 'READY');
  assert.equal(out.member?.id, m.id);
  assert.deepEqual(Object.keys(out.member!).sort(), ['birthDate', 'cpf', 'email', 'fullName', 'id', 'photoKey', 'socialName']);
});

test('ficha arquivada ou de falecido: AMBIGUOUS_PROFILE, sem a ficha', async () => {
  for (const over of [{ archivedAt: new Date() }, { status: 'DECEASED' }]) {
    const f = fakeDb();
    addMember(f, { legacyUserId: USER, ...over });
    const out = await new SiteIdentityService(f.prisma).resolve(TENANT, WHO);
    assert.deepEqual([out.state, out.member], ['AMBIGUOUS_PROFILE', null]);
  }
});

test('ligação em outra igreja, ou de outra conta, não vale', async () => {
  const f = fakeDb();
  addMember(f, { legacyUserId: USER, tenantId: OTHER_TENANT.id });
  addMember(f, { legacyUserId: USER2 });
  assert.equal((await new SiteIdentityService(f.prisma).resolve(TENANT, WHO)).state, 'NO_PROFILE');
});

test('requireReady responde 403 com o estado', () => {
  for (const state of ['NO_PROFILE', 'EMAIL_NOT_VERIFIED', 'AMBIGUOUS_PROFILE'] as const)
    assert.throws(
      () => requireReady({ tenant: TENANT, siteUserId: USER, email: 'a@exemplo.org', state, member: null }),
      (e: unknown) => e instanceof ForbiddenException && errorInfo(e).state === state,
    );
});

function guardCall(headers: Record<string, unknown>) {
  const f = fakeDb();
  const tenants = { findBySlugOrThrow: async () => TENANT } as unknown as TenantsService;
  const req: Record<string, unknown> = { headers, params: { slug: TENANT.slug } };
  const set: Record<string, string> = {};
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader: (k: string, v: string) => (set[k] = v) }) }),
  };
  return { req, set, run: () => new SiteIdentityGuard(tenants, new SiteIdentityService(f.prisma)).canActivate(ctx as never) };
}
const GOOD = { 'x-site-user-id': USER, 'x-site-user-email': 'ana@exemplo.org', 'x-site-email-verified': 'true' };

test('guarda: grava a identidade e proíbe cache', async () => {
  await withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET }, async () => {
    const c = guardCall(GOOD);
    assert.equal(await c.run(), true);
    assert.equal((c.req.siteIdentity as { state: string }).state, 'NO_PROFILE');
    assert.equal(c.set['Cache-Control'], 'private, no-store');
  });
});

test('guarda: cabeçalho ausente ou inválido responde 400', async () => {
  await withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET }, async () => {
    for (const bad of [
      { 'x-site-user-id': undefined },
      { 'x-site-user-id': 'abc' },
      { 'x-site-user-email': undefined },
      { 'x-site-user-email': 'sem-arroba' },
      { 'x-site-email-verified': undefined },
      { 'x-site-email-verified': 'sim' },
    ])
      assert.equal((await failure(() => guardCall({ ...GOOD, ...bad }).run())).status, 400, JSON.stringify(bad));
  });
});

test('guarda: sem o segredo configurado responde 401, também fora de produção', async () => {
  await withEnv({ PUBLIC_PARTICIPANT_API_SECRET: undefined, NODE_ENV: 'development' }, async () => {
    assert.equal((await failure(() => guardCall(GOOD).run())).status, 401);
  });
});

test('contador: com o segredo conta por conta; sem ele, por IP', async () => {
  const req = (h: Record<string, string>) => ({ ip: '203.0.113.7', headers: h });
  await withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET }, () => {
    assert.equal(siteUserTracker(req({ 'x-participant-secret': SECRET, 'x-site-user-id': USER })), `site-user:${USER}`);
    assert.equal(siteUserTracker(req({ 'x-participant-secret': 'errado', 'x-site-user-id': USER })), '203.0.113.7');
    assert.equal(siteUserTracker(req({ 'x-participant-secret': SECRET, 'x-site-user-id': 'abc' })), '203.0.113.7');
  });
  await withEnv({ PUBLIC_PARTICIPANT_API_SECRET: undefined, NODE_ENV: 'development' }, () => {
    assert.equal(siteUserTracker(req({ 'x-site-user-id': USER })), '203.0.113.7');
  });
});

test('perPerson: sem grupo segue a chave padrão; com grupo, rotas diferentes dividem a contagem', () => {
  assert.deepEqual(perPerson(5, 1000), { public: { limit: 5, ttl: 1000, getTracker: siteUserTracker } });
  const key = perPerson(5, 1000, 'consents').public.generateKey!;
  assert.equal(key({} as never, 'a', 'public'), key({ outra: 1 } as never, 'a', 'public'));
  assert.notEqual(key({} as never, 'a', 'public'), key({} as never, 'b', 'public'));
});
