import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { MediaCollectionsService } from './media-collections.service';

const TENANT = '11111111-1111-4111-8111-111111111111';
const user = { userId: '22222222-2222-4222-8222-222222222222', tenantId: TENANT } as never;
const base = { tenantId: TENANT, refId: null, coverAssetId: null, sortOrder: 0 };
const BRAND = { ...base, id: 'brand', parentId: null, type: 'BRAND', name: 'Marca' };
const MANUAL_A = { ...base, id: 'a', parentId: null, type: 'MANUAL', name: 'Eventos' };
const storage = { getStableSignedUrl: async (key: string) => `https://signed/${key}` };
const audit = { record: async () => undefined };

const service = (prisma: object) => new MediaCollectionsService(prisma as never, storage as never, audit as never);

test('Marca: confere de novo dentro da trava, cria uma só e fica no topo', async () => {
  const calls: string[] = [];
  const tx = {
    $executeRaw: async () => void calls.push('lock'),
    mediaCollection: { findFirst: async () => (calls.push('recheck'), BRAND), create: async () => (calls.push('create'), BRAND) },
  };
  const prisma = {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    mediaAsset: { groupBy: async () => [] },
    mediaCollection: { findFirst: async () => null, findMany: async () => [MANUAL_A, BRAND] },
  };
  const tree = await service(prisma).tree(TENANT); // a outra leitura criou antes
  assert.deepEqual([calls, tree[0].type, tree[0].name], [['lock', 'recheck'], 'BRAND', 'Marca']);
});

/** Prisma falso em que `$transaction` entrega um `tx` com as mesmas tabelas e registra a ordem das chamadas. */
function locked(tables: Record<string, object>, calls: string[] = []) {
  const tx = {
    $executeRaw: async () => void calls.push('lock'),
    ...tables,
  };
  return { calls, prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx), ...tables } };
}
const collections = (rows: object[], calls: string[] = [], extra: object = {}) =>
  ({ findMany: async () => (calls.push('read'), rows), ...extra });

test('coleção: nome repetido entre irmãs (sem diferenciar maiúscula) é 409', async () => {
  const { prisma } = locked({ mediaCollection: collections([MANUAL_A]) });
  await assert.rejects(service(prisma).create(user, { name: 'EVENTOS', parentId: null }), ConflictException);
});

test('coleção: pai de outra igreja é 400', async () => {
  const { prisma } = locked({ mediaCollection: collections([MANUAL_A]) });
  await assert.rejects(service(prisma).create(user, { name: 'Novo', parentId: 'outra' }), BadRequestException);
});

test('coleção: só MANUAL muda e só vazia sai', async () => {
  const { prisma } = locked({
    mediaCollection: collections([BRAND, MANUAL_A, { ...base, id: 'f', parentId: 'a', type: 'MANUAL', name: 'Filha' }]),
    mediaAsset: { count: async () => 0 },
    mediaUploadLink: { count: async () => 0 },
  });
  const s = service(prisma);
  await assert.rejects(s.update(user, 'brand', { name: 'Outra' }), ConflictException);
  await assert.rejects(s.remove(user, 'brand'), ConflictException);
  await assert.rejects(s.remove(user, 'a'), /subcoleções/); // tem filha
});

test('coleção: com arquivo (mesmo arquivado) não exclui', async () => {
  const { prisma } = locked({
    mediaCollection: collections([MANUAL_A]),
    mediaAsset: { count: async () => 1 },
    mediaUploadLink: { count: async () => 0 },
  });
  await assert.rejects(service(prisma).remove(user, 'a'), /arquivos/);
});

test('escritas: pegam a trava dentro da transação antes de ler a árvore', async () => {
  const calls: string[] = [];
  const { prisma } = locked(
    {
      mediaCollection: collections([MANUAL_A], calls, {
        create: async () => (calls.push('write'), { ...MANUAL_A, id: 'n', name: 'Novo' }),
        update: async () => (calls.push('write'), { ...MANUAL_A, name: 'Outro' }),
        deleteMany: async () => (calls.push('write'), { count: 1 }),
      }),
      mediaAsset: { count: async () => 0, groupBy: async () => [] },
      mediaUploadLink: { count: async () => 0 },
    },
    calls,
  );
  const s = service(prisma);
  const order: string[][] = [];
  for (const run of [
    () => s.create(user, { name: 'Novo', parentId: null }),
    () => s.update(user, 'a', { name: 'Outro' }),
    () => s.remove(user, 'a'),
  ]) {
    calls.length = 0;
    await run();
    order.push(calls.filter((c) => c !== 'write').slice(0, 2));
  }
  assert.deepEqual(order, [['lock', 'read'], ['lock', 'read'], ['lock', 'read']]);
});

test('update sem mudança real não escreve nem audita', async () => {
  const audited: unknown[] = [];
  const calls: string[] = [];
  const { prisma } = locked(
    { mediaCollection: collections([MANUAL_A], calls, { update: async () => (calls.push('write'), MANUAL_A) }), mediaAsset: { groupBy: async () => [] } },
    calls,
  );
  const s = new MediaCollectionsService(prisma as never, storage as never, { record: async (...a: unknown[]) => void audited.push(a) } as never);
  await s.update(user, 'a', {});
  await s.update(user, 'a', { name: 'Eventos', sortOrder: 0 });
  assert.deepEqual([audited.length, calls.includes('write')], [0, false]);
});
