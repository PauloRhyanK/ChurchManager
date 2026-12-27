import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminUserRole, AdminUserStatus } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { VALIDATION_PIPE_OPTIONS } from '../../../validation-options';
import { MediaAccessGuard } from '../access/media-access.guard';
import { MediaJobsController } from '../worker/media-jobs.controller';
import { MediaJobsService } from '../worker/media-jobs.service';
import { AssetStatusQueryDto } from './dto/asset-status-query.dto';
import { MediaAssetsController } from './media-assets.controller';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';

function member(permissions: AuthUser['permissions']): AuthUser {
  return {
    userId: 'u1',
    tenantId: TENANT,
    tenantSlug: 'demo',
    email: 'a@b.c',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}

function check(controller: { prototype: object }, method: string, user: AuthUser): boolean {
  const proto = controller.prototype as Record<string, (...a: never[]) => unknown>;
  const ctx = {
    getHandler: () => proto[method],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  };
  return new MediaAccessGuard(new Reflector()).canActivate(ctx as never);
}

test('assets: get e status passam com VIEW em MEDIA, MEDIA_ADMIN ou MEDIA_PHOTOS; sem nenhum, 403', () => {
  for (const user of [member({ MEDIA: 'VIEW' }), member({ MEDIA_ADMIN: 'VIEW' }), member({ MEDIA_PHOTOS: 'VIEW' })]) {
    for (const m of ['get', 'status']) assert.equal(check(MediaAssetsController, m, user), true, m);
  }
  for (const user of [member({}), member({ EVENTS: 'EDIT' })]) {
    for (const m of ['get', 'status']) assert.throws(() => check(MediaAssetsController, m, user), ForbiddenException, m);
  }
});

test('assets: reprocess só com MEDIA_ADMIN:EDIT', () => {
  assert.equal(check(MediaAssetsController, 'reprocess', member({ MEDIA_ADMIN: 'EDIT' })), true);
  for (const user of [member({ MEDIA_ADMIN: 'VIEW' }), member({ MEDIA: 'EDIT' }), member({ MEDIA_PHOTOS: 'EDIT' })]) {
    assert.throws(() => check(MediaAssetsController, 'reprocess', user), ForbiddenException);
  }
});

test('jobs: summary com MEDIA_ADMIN:VIEW; MEDIA:EDIT recebe 403', () => {
  assert.equal(check(MediaJobsController, 'summary', member({ MEDIA_ADMIN: 'VIEW' })), true);
  assert.throws(() => check(MediaJobsController, 'summary', member({ MEDIA: 'EDIT' })), ForbiddenException);
});

test('assets: GET assets/status é declarada antes de GET assets/:id', () => {
  const names = Object.getOwnPropertyNames(MediaAssetsController.prototype);
  assert.ok(names.indexOf('status') < names.indexOf('get'), names.join(','));
});

const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function parseQuery(query: unknown): Promise<AssetStatusQueryDto> {
  return (await pipe.transform(query, { type: 'query', metatype: AssetStatusQueryDto })) as AssetStatusQueryDto;
}

test('AssetStatusQueryDto: de 1 a 100 UUIDs separados por vírgula', async () => {
  assert.deepEqual((await parseQuery({ ids: `${uuid(1)},${uuid(2)}` })).ids, [uuid(1), uuid(2)]);
  const hundred = Array.from({ length: 100 }, (_, i) => uuid(i + 1));
  assert.equal((await parseQuery({ ids: hundred.join(',') })).ids.length, 100);
  await assert.rejects(parseQuery({ ids: [...hundred, uuid(101)].join(',') }), BadRequestException);
  await assert.rejects(parseQuery({ ids: `${uuid(1)},nao-e-uuid` }), BadRequestException);
  await assert.rejects(parseQuery({ ids: '' }), BadRequestException);
  await assert.rejects(parseQuery({}), BadRequestException);
  await assert.rejects(parseQuery({ ids: uuid(1), tenantId: OTHER_TENANT }), BadRequestException);
});

test('jobs: summary devolve { queued, running, failedLast24h, oldestQueuedAt } só da igreja do usuário', async () => {
  const now = Date.now();
  const jobs = [
    { tenantId: TENANT, status: 'QUEUED', createdAt: new Date('2026-12-20T10:00:00Z'), finishedAt: null },
    { tenantId: TENANT, status: 'QUEUED', createdAt: new Date('2026-12-20T11:00:00Z'), finishedAt: null },
    { tenantId: TENANT, status: 'RUNNING', createdAt: new Date(now), finishedAt: null },
    { tenantId: TENANT, status: 'FAILED', createdAt: new Date(now), finishedAt: new Date(now - 60_000) },
    { tenantId: TENANT, status: 'FAILED', createdAt: new Date(now), finishedAt: new Date(now - 48 * 3600_000) },
    { tenantId: OTHER_TENANT, status: 'QUEUED', createdAt: new Date('2026-12-01T00:00:00Z'), finishedAt: null },
    { tenantId: OTHER_TENANT, status: 'RUNNING', createdAt: new Date(now), finishedAt: null },
    { tenantId: OTHER_TENANT, status: 'FAILED', createdAt: new Date(now), finishedAt: new Date(now) },
  ];
  type Where = { tenantId: string; status: string; finishedAt?: { gte: Date } };
  const hit = (j: (typeof jobs)[number], w: Where) =>
    j.tenantId === w.tenantId && j.status === w.status && (!w.finishedAt || (j.finishedAt !== null && j.finishedAt >= w.finishedAt.gte));
  const prisma = {
    mediaJob: {
      count: async ({ where }: { where: Where }) => jobs.filter((j) => hit(j, where)).length,
      findFirst: async ({ where }: { where: Where }) =>
        jobs.filter((j) => hit(j, where)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null,
    },
  };
  const controller = new MediaJobsController(new MediaJobsService(prisma as never));
  assert.deepEqual(await controller.summary(member({ MEDIA_ADMIN: 'VIEW' })), {
    queued: 2,
    running: 1,
    failedLast24h: 1,
    oldestQueuedAt: '2026-12-20T10:00:00.000Z',
  });
});

/** Lê o limite `public` como o `ThrottlerGuard` lê: rota primeiro, depois a classe. */
function publicThrottle(controller: { prototype: object }, method: string): { limit: unknown; ttl: unknown } {
  const handler = (controller.prototype as Record<string, () => unknown>)[method];
  const reflector = new Reflector();
  const targets = [handler, controller as never];
  return {
    limit: reflector.getAllAndOverride('THROTTLER:LIMITpublic', targets),
    ttl: reflector.getAllAndOverride('THROTTLER:TTLpublic', targets),
  };
}

test('assets/status tem o limite public de 600 por 60 s; as outras rotas seguem o padrão', () => {
  assert.deepEqual(publicThrottle(MediaAssetsController, 'status'), { limit: 600, ttl: 60_000 });
  const none = { limit: undefined, ttl: undefined };
  assert.deepEqual(publicThrottle(MediaAssetsController, 'get'), none);
  assert.deepEqual(publicThrottle(MediaAssetsController, 'reprocess'), none);
  assert.deepEqual(publicThrottle(MediaJobsController, 'summary'), none);
});
