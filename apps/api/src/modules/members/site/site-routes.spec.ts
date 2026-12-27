import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, type Type, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import { AdminUserRole, AdminUserStatus, PermissionLevel } from '@prisma/client';
import { VALIDATION_PIPE_OPTIONS } from '../../../validation-options';
import { PermissionsGuard } from '../../access/permissions.guard';
import { ParticipantSecretGuard } from '../../events/participant-secret.guard';
import { MembersDuplicatesService } from '../duplicates/members-duplicates.service';
import { AcceptBatchDto } from '../links/members-links.dto';
import { MembersService } from '../members.service';
import { MembersTimelineService } from '../members-timeline.service';
import { MemberAreaController } from './member-area.controller';
import {
  ApproveLinkDto, ContributionsQueryDto, CreateChangeRequestDto, GrantConsentDto, LinkRequestDto, RegistrationsQueryDto, SiteReasonDto,
  UpdateContactDto,
} from './site.dto';
import { SiteIdentityGuard } from './site-identity.guard';
import { SiteAccountController, SiteRequestsController } from './site-requests.controller';
import {
  addMember, ADMIN, CPF, CPF2, failure, fakeAudit, fakeDb, type Row, SECRET, TENANT, USER, USER2, withEnv,
} from './testing';

const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);
const parse = <T>(metatype: Type<T>, body: unknown, type: 'body' | 'query' = 'body') => pipe.transform(body, { type, metatype }) as Promise<T>;
const bad = (metatype: Type<unknown>, body: unknown, type: 'body' | 'query' = 'body') =>
  assert.rejects(() => parse(metatype, body, type), BadRequestException, JSON.stringify(body));

test('corpos: campo desconhecido, faltando ou em formato errado responde 400', async () => {
  const link = { fullName: 'Ana de Teste', cpf: '529.982.247-25', birthDate: '1990-05-10' };
  await parse(LinkRequestDto, link);
  for (const over of [{ extra: 1 }, { cpf: '11111111111' }, { cpf: undefined }, { cpf: null }, { birthDate: '10/05/1990' }, { birthDate: null }, { fullName: ' A ' }, { fullName: 'x'.repeat(256) }])
    await bad(LinkRequestDto, { ...link, ...over });

  const address = { zipCode: '29000-000', street: 'Rua', streetNumber: '', complement: null, district: null, city: null, state: 'es' };
  const ok = await parse(UpdateContactDto, { phone: '(27) 90000-0000', address });
  assert.deepEqual([ok.phone, ok.address?.zipCode, ok.address?.streetNumber, ok.address?.state], ['27900000000', '29000000', null, 'ES']);
  assert.equal((await parse(UpdateContactDto, { phone: null })).phone, null);
  const { city: _city, ...missing } = address;
  void _city;
  for (const b of [{ address: missing }, { address: {} }, { address: null }, { address: [] }, { address: 'x' }, { address: { ...address, zipCode: '1' } }, { address: { ...address, state: 'ESP' } }, { address: { ...address, extra: 1 } }, { phone: '1'.repeat(21) }, { phone: 'abc' }, { address: { ...address, zipCode: 'abc' } }, { email: 'a@exemplo.org' }])
    await bad(UpdateContactDto, b);

  assert.equal((await parse(CreateChangeRequestDto, { field: 'socialName', value: null })).value, null);
  for (const b of [{ field: 'phone', value: '1' }, { field: 'cpf' }, { value: 'x' }, { field: 'status', value: 'MEMBER' }]) await bad(CreateChangeRequestDto, b);
  for (const purpose of ['REGISTRATION', 'BIOMETRICS', 'X']) await bad(GrantConsentDto, { purpose, termVersion: '1' });
  await bad(ApproveLinkDto, { memberId: USER, verifiedBy: 'EMAIL' });
  await bad(SiteReasonDto, { reason: ' ' });
  await bad(AcceptBatchDto, { matchBy: 'LEGACY_USER' });
  await bad(ContributionsQueryDto, { pageSize: '51' }, 'query');
  assert.deepEqual({ ...(await parse(RegistrationsQueryDto, {}, 'query')) }, { period: 'upcoming', page: 1, pageSize: 20 });
});

test('rotas do membro: segredo primeiro, identidade depois', () => {
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, MemberAreaController), [ParticipantSecretGuard, SiteIdentityGuard]);
});

test('rotas do painel: ver Pessoas não basta', () => {
  const guard = new PermissionsGuard(new Reflector());
  const can = (controller: Type<unknown>, name: string, level: PermissionLevel) => {
    const user = { userId: 'u', tenantId: TENANT.id, role: AdminUserRole.TENANT_MEMBER, status: AdminUserStatus.ACTIVE, permissions: { MEMBERS: level } };
    try {
      return guard.canActivate({
        getClass: () => controller, getHandler: () => (controller.prototype as Row)[name], switchToHttp: () => ({ getRequest: () => ({ user }) }),
      } as never);
    } catch {
      return false;
    }
  };
  for (const c of [SiteRequestsController, SiteAccountController] as Type<unknown>[])
    for (const name of Object.getOwnPropertyNames(c.prototype).filter((n) => n !== 'constructor')) {
      assert.equal(can(c, name, PermissionLevel.VIEW), false, name);
      assert.equal(can(c, name, PermissionLevel.EDIT), true, name);
    }
});

function throttled() {
  const hits = new Map<string, number>();
  const storage: ThrottlerStorage = {
    async increment(key, ttl, limit) {
      const totalHits = (hits.get(key) ?? 0) + 1;
      hits.set(key, totalHits);
      return { totalHits, timeToExpire: ttl / 1000, isBlocked: totalHits > limit, timeToBlockExpire: 0 };
    },
  };
  const guard = new ThrottlerGuard(
    [{ name: 'public', ttl: 60_000, limit: 30 }, { name: 'links', ttl: 60_000, limit: 20 }, { name: 'platform', ttl: 60_000, limit: 10 }],
    storage, new Reflector(),
  );
  return async (name: string, headers: Row, ip = '203.0.113.7') => {
    await guard.onModuleInit();
    const ctx = {
      getClass: () => MemberAreaController,
      getHandler: () => (MemberAreaController.prototype as unknown as Row)[name],
      switchToHttp: () => ({ getRequest: () => ({ ip, headers }), getResponse: () => ({ header: () => undefined }) }),
    };
    for (let i = 0; i < 500; i++) {
      try {
        await guard.canActivate(ctx as never);
      } catch (e) {
        assert.ok(e instanceof ThrottlerException);
        return i;
      }
    }
    return Infinity;
  };
}
const who = (id: string, secret = SECRET) => ({ 'x-participant-secret': secret, 'x-site-user-id': id });

test('limites por conta: uma pessoa não gasta o da outra, e sem segredo a conta é por IP', () =>
  withEnv({ PUBLIC_PARTICIPANT_API_SECRET: SECRET }, async () => {
    for (const [name, limit] of [['me', 120], ['updateContact', 10], ['createChange', 10], ['grantConsent', 20]] as const) {
      const hit = throttled();
      assert.equal(await hit(name, who(USER)), limit, name);
      assert.equal(await hit(name, who(USER2)), limit, `${name}: outra conta`);
      assert.equal(await hit(name, who(USER, 'errado')), limit, `${name}: por IP`);
      assert.equal(await hit(name, who(USER2, 'errado')), 0, `${name}: trocar o cabeçalho não ajuda`);
    }
    const hit = throttled();
    await hit('grantConsent', who(USER));
    assert.equal(await hit('revokeConsent', who(USER)), 0, 'dar e retirar dividem o limite');
  }));

function panel() {
  const f = fakeDb();
  const { audit } = fakeAudit();
  const timeline = new MembersTimelineService(f.prisma, audit);
  const storage = { isConfigured: () => false } as never;
  const members = new MembersService(f.prisma, audit, storage, timeline);
  f.add('adminUser', { ...ADMIN, tenantId: TENANT.id, name: 'Secretaria', email: 'sec@exemplo.org', passwordHash: 'x' });
  return { f, members, duplicates: new MembersDuplicatesService(f.prisma, audit, members, timeline, storage) };
}

test('detalhe da ficha: diz se há conta, sem o id dela', async () => {
  const { f, members } = panel();
  const at = new Date();
  const m = addMember(f, { legacyUserId: USER, siteLinkedAt: at });
  const d = (await members.getDetail(TENANT.id, m.id, { canEdit: true })) as Row;
  assert.deepEqual(d.siteAccount, { linked: true, linkedAt: at });
  assert.doesNotMatch(JSON.stringify(d), new RegExp(`${USER}|legacyUserId`));
});

test('juntar fichas: contas diferentes respondem 409; com uma só, ela passa para a que fica', async () => {
  const pair = (s: ReturnType<typeof panel>, a: Row, b: Row) => {
    const [x, y] = [addMember(s.f, a), addMember(s.f, { cpf: CPF2, ...b })];
    return { x, y, c: s.f.add('memberDuplicateCandidate', { tenantId: TENANT.id, memberAId: x.id, memberBId: y.id, score: 90, reason: 'x' }) };
  };
  const s = panel();
  const two = pair(s, { legacyUserId: USER }, { legacyUserId: USER2 });
  const got = await failure(() => s.duplicates.merge(TENANT.id, ADMIN, two.c.id, { survivorId: two.x.id }));
  assert.deepEqual([got.status, got.code, two.x.legacyUserId, two.y.legacyUserId, two.y.archivedAt], [409, 'TWO_SITE_ACCOUNTS', USER, USER2, null]);
  assert.doesNotMatch(JSON.stringify(await s.duplicates.detail(TENANT.id, two.c.id)), new RegExp(`${USER}|${USER2}`));

  const t = panel();
  const at = new Date('2026-01-01');
  const one = pair(t, {}, { legacyUserId: USER, siteLinkedAt: at });
  const change = t.f.add('memberChangeRequest', { tenantId: TENANT.id, memberId: one.y.id, field: 'cpf', requestedValue: CPF });
  await t.duplicates.merge(TENANT.id, ADMIN, one.c.id, { survivorId: one.x.id });
  assert.deepEqual([one.x.legacyUserId, one.x.siteLinkedAt, one.y.legacyUserId, one.y.siteLinkedAt], [USER, at, null, null]);
  assert.deepEqual([change.status, change.requestedValue], ['CANCELED', null]);
});
