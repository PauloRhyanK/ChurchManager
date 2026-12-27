import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ForbiddenException, RequestMethod, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import { VALIDATION_PIPE_OPTIONS } from '../../../../validation-options';
import { ParticipantSecretGuard } from '../../../events/participant-secret.guard';
import { SiteIdentityGuard } from '../../../members/site/site-identity.guard';
import { CreatePhotoOrderDto, DownloadDto, RemovalRequestDto, SiteEnrollmentDto } from './dto/site-photos.dto';
import { PublicMediaPhotosController } from './public-media-photos.controller';

const SECRET = 'segredo-de-teste';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const proto = PublicMediaPhotosController.prototype as unknown as Record<string, (...args: never[]) => unknown>;
const HANDLERS = ['me', 'album', 'notMe', 'requestRemoval', 'createOrder', 'orderStatus', 'download', 'zip', 'createEnrollment', 'deleteEnrollment'];

test('toda rota do controller está na lista, e o segredo vem antes da identidade', () => {
  assert.deepEqual(Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').sort(), [...HANDLERS].sort());
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, PublicMediaPhotosController), [ParticipantSecretGuard, SiteIdentityGuard]);
  for (const h of HANDLERS) assert.equal(Reflect.getMetadata(GUARDS_METADATA, proto[h]), undefined, h);
});

test('rotas e códigos de resposta são os do contrato', () => {
  const route = (h: string) => [
    RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[h]) as number],
    Reflect.getMetadata(PATH_METADATA, proto[h]),
    Reflect.getMetadata(HTTP_CODE_METADATA, proto[h]),
  ];
  assert.equal(Reflect.getMetadata(PATH_METADATA, PublicMediaPhotosController), 'public/tenants/:slug/media/photos');
  assert.deepEqual(Object.fromEntries(HANDLERS.map((h) => [h, route(h)])), {
    me: ['GET', 'me', undefined],
    album: ['GET', 'me/albums/:albumId', undefined],
    notMe: ['POST', 'me/albums/:albumId/photos/:photoId/not-me', 200],
    requestRemoval: ['POST', 'me/albums/:albumId/photos/:photoId/removal-request', 200],
    createOrder: ['POST', 'me/albums/:albumId/orders', undefined],
    orderStatus: ['GET', 'me/orders/:orderId', undefined],
    download: ['POST', 'me/albums/:albumId/downloads', 200],
    createEnrollment: ['POST', 'me/enrollment', undefined],
    deleteEnrollment: ['DELETE', 'me/enrollment', undefined],
    zip: ['POST', 'me/albums/:albumId/zip', 200],
  });
});

test('fora de READY só GET /me responde; nenhuma rota recebe id de ficha', () => {
  const identity = { state: 'NO_PROFILE', member: null };
  const ctx = { switchToHttp: () => ({ getRequest: () => ({ siteIdentity: identity }) }) };
  for (const h of HANDLERS) {
    const args = Object.entries(Reflect.getMetadata(ROUTE_ARGS_METADATA, PublicMediaPhotosController, h) as Record<string, { data?: string; factory?: (d: unknown, c: unknown) => unknown }>);
    const who = args.filter(([key]) => key.includes('__customRouteArgs__')).map(([, a]) => a.factory!);
    assert.equal(who.length, 1, h);
    if (h === 'me') assert.equal(who[0](undefined, ctx), identity);
    else assert.throws(() => who[0](undefined, ctx), ForbiddenException, h);
    for (const [, a] of args) assert.ok(!/member|person/i.test(String(a.data ?? '')), h);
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
  const names = ['public', 'links', 'platform'];
  const guard = new ThrottlerGuard(names.map((name) => ({ name, ttl: 60_000, limit: 10 })), storage, new Reflector());
  return async (handler: string, user: string) => {
    await guard.onModuleInit();
    const ctx = {
      getClass: () => PublicMediaPhotosController,
      getHandler: () => proto[handler],
      switchToHttp: () => ({
        getRequest: () => ({ ip: '203.0.113.7', headers: { 'x-participant-secret': SECRET, 'x-site-user-id': user } }),
        getResponse: () => ({ header: () => undefined }),
      }),
    };
    for (let i = 0; i < 500; i += 1) {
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

test('limites por conta: leitura 120, pedido 6, retirada 10, cadastro 5; outra conta no mesmo IP tem a própria contagem', async () => {
  const before = process.env.PUBLIC_PARTICIPANT_API_SECRET;
  process.env.PUBLIC_PARTICIPANT_API_SECRET = SECRET;
  try {
    for (const [handler, limit] of [['me', 120], ['createOrder', 6], ['requestRemoval', 10], ['createEnrollment', 5]] as const) {
      const hit = throttled();
      assert.equal(await hit(handler, USER), limit, handler);
      assert.equal(await hit(handler, OTHER), limit, handler);
    }
  } finally {
    if (before === undefined) delete process.env.PUBLIC_PARTICIPANT_API_SECRET;
    else process.env.PUBLIC_PARTICIPANT_API_SECRET = before;
  }
});

test('corpos: campo desconhecido, id que não é UUID e texto longo respondem 400', async () => {
  const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);
  const bad = (metatype: never, body: unknown) => assert.rejects(() => pipe.transform(body, { type: 'body', metatype }), BadRequestException, JSON.stringify(body));
  await bad(DownloadDto as never, { photoId: 'x' });
  await bad(DownloadDto as never, { photoId: USER, memberId: USER });
  await bad(RemovalRequestDto as never, { note: 'x'.repeat(256) });
  await bad(CreatePhotoOrderDto as never, { amountCents: 2000, idempotencyKey: 'chave-longa', memberId: USER });
  await bad(SiteEnrollmentDto as never, { termVersion: '1' });
  await bad(SiteEnrollmentDto as never, { accept: 'false', termVersion: '1' });
  await bad(SiteEnrollmentDto as never, { accept: 'true', termVersion: '1', birthDate: '10/05/1990' });
  await pipe.transform({ accept: 'true', termVersion: '1' }, { type: 'body', metatype: SiteEnrollmentDto });
  await pipe.transform({}, { type: 'body', metatype: RemovalRequestDto });
});
