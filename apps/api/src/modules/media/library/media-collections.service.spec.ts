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

/** Coleções de sistema guardadas num Prisma falso; `findFirst` aplica o `where` como o banco. */
function systemStore(initial: object[]) {
  const rows: Record<string, any>[] = initial.map((r) => ({ ...r }));
  const calls: string[] = [];
  const matches = (r: Record<string, any>, where: Record<string, any>) =>
    Object.entries(where).every(([k, v]) =>
      v && typeof v === 'object' && 'equals' in v
        ? String(r[k]).toLocaleLowerCase('pt-BR') === String(v.equals).toLocaleLowerCase('pt-BR')
        : r[k] === v,
    );
  const mediaCollection = {
    findFirst: async ({ where }: { where: Record<string, any> }) => {
      calls.push('find');
      const r = rows.find((x) => matches(x, where));
      return r ? { id: r.id } : null;
    },
    create: async ({ data }: { data: Record<string, any> }) => {
      calls.push('create');
      const row = { ...base, ...data, id: `novo-${rows.length}` };
      rows.push(row);
      return { id: row.id };
    },
  };
  return { rows, ...locked({ mediaCollection }, calls) };
}

const DEMANDAS = { ...base, id: 'demandas', parentId: null, type: 'TASK', name: 'Demandas' };
const DEMANDA_X = { ...base, id: 'dx', parentId: 'demandas', type: 'TASK', name: 'Cartaz do retiro', refId: 'task-1' };

test('ensureSystemCollection: com refId reaproveita a coleção daquela referência (mesmo com outro nome)', async () => {
  const { prisma, rows, calls } = systemStore([DEMANDAS, DEMANDA_X]);
  const got = await service(prisma).ensureSystemCollection(TENANT, {
    type: 'TASK' as never,
    name: 'Nome novo da demanda',
    parentId: 'demandas',
    refId: 'task-1',
  });
  assert.deepEqual(got, { id: 'dx' });
  assert.equal(rows.length, 2);
  assert.deepEqual(calls, ['lock', 'find']);
});

test('ensureSystemCollection: sem refId acha pelo pai e pelo nome sem diferenciar maiúsculas', async () => {
  const { prisma, rows, calls } = systemStore([{ ...DEMANDAS, id: 'outra', parentId: 'x' }, DEMANDAS]);
  const got = await service(prisma).ensureSystemCollection(TENANT, { type: 'TASK' as never, name: 'DEMANDAS' });
  assert.deepEqual(got, { id: 'demandas' });
  assert.equal(rows.length, 2);
  assert.deepEqual(calls, ['lock', 'find']);
});

test('ensureSystemCollection: nada combina, cria uma com tipo, pai e refId e devolve { id }', async () => {
  const { prisma, rows, calls } = systemStore([DEMANDAS, DEMANDA_X]);
  const s = service(prisma);
  const byRef = await s.ensureSystemCollection(TENANT, { type: 'TASK' as never, name: 'Cartaz do retiro', parentId: 'demandas', refId: 'task-2' });
  const byName = await s.ensureSystemCollection(TENANT, { type: 'ALBUM' as never, name: 'Demandas' }); // mesmo nome, outro tipo
  assert.deepEqual([byRef, byName], [{ id: 'novo-2' }, { id: 'novo-3' }]);
  assert.deepEqual(
    rows.slice(2).map((r) => [r.tenantId, r.type, r.name, r.parentId, r.refId]),
    [
      [TENANT, 'TASK', 'Cartaz do retiro', 'demandas', 'task-2'],
      [TENANT, 'ALBUM', 'Demandas', null, null],
    ],
  );
  assert.deepEqual(calls, ['lock', 'find', 'create', 'lock', 'find', 'create']);
});

test('capa: só arquivo da igreja que está no acervo; fora do acervo (álbum) é 400', async () => {
  const COVER = '33333333-3333-4333-8333-333333333333';
  const assets = [
    { id: COVER, tenantId: TENANT, inLibrary: false }, // foto de álbum
    { id: 'outra-igreja', tenantId: 'outro', inLibrary: true },
  ];
  const wheres: object[] = [];
  const findFirst = async ({ where }: { where: Record<string, unknown> }) => {
    wheres.push(where);
    return assets.find((a) => Object.entries(where).every(([k, v]) => (a as Record<string, unknown>)[k] === v)) ?? null;
  };
  const { prisma } = locked({
    mediaCollection: collections([MANUAL_A], [], { update: async () => ({ ...MANUAL_A, coverAssetId: COVER }) }),
    mediaAsset: { findFirst, groupBy: async () => [], findMany: async () => [] },
  });
  const s = service(prisma);
  await assert.rejects(s.update(user, 'a', { coverAssetId: COVER }), BadRequestException);
  await assert.rejects(s.update(user, 'a', { coverAssetId: 'outra-igreja' }), BadRequestException);
  assert.deepEqual(wheres[0], { id: COVER, tenantId: TENANT, inLibrary: true });

  assets[0].inLibrary = true;
  const node = await s.update(user, 'a', { coverAssetId: COVER });
  assert.equal(node.id, 'a');
});
