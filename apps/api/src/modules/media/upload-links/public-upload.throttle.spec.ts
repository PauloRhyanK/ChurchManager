import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Reflector } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { PublicUploadLinksController } from './public-upload-links.controller';

/** Limite e janela que o guard real aplica no handler: o storage falso guarda o que recebeu. */
async function limitOf(handlerName: string): Promise<{ limit: number; ttl: number }> {
  const seen: { limit: number; ttl: number }[] = [];
  const guard = new ThrottlerGuard(
    [
      { name: 'public', ttl: 60_000, limit: 30 },
      { name: 'links', ttl: 60_000, limit: 20 },
      { name: 'platform', ttl: 60_000, limit: 10 },
    ],
    {
      increment: async (_key: string, ttl: number, limit: number) => {
        seen.push({ limit, ttl });
        return { totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 };
      },
    },
    new Reflector(),
  );
  await guard.onModuleInit();
  const handler = (PublicUploadLinksController.prototype as unknown as Record<string, unknown>)[handlerName];
  assert.equal(typeof handler, 'function', `handler ${handlerName} inexistente`);
  await guard.canActivate({
    getClass: () => PublicUploadLinksController,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({ ip: '203.0.113.7', headers: {} }),
      getResponse: () => ({ header: () => undefined }),
    }),
  } as unknown as Parameters<ThrottlerGuard['canActivate']>[0]);
  assert.equal(seen.length, 1, 'só o throttler public conta');
  return seen[0];
}

test('limites por IP da página de envio', async () => {
  assert.deepEqual([await limitOf('page'), await limitOf('status')], [{ limit: 60, ttl: 60_000 }, { limit: 60, ttl: 60_000 }]);
  assert.deepEqual(await limitOf('createBatch'), { limit: 5, ttl: 3_600_000 });
  for (const h of ['openUpload', 'parts', 'complete', 'poster', 'cancel']) assert.deepEqual(await limitOf(h), { limit: 600, ttl: 3_600_000 }, h);
});
