import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { AdminUserRole, AdminUserStatus } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { LibraryDeleteService } from './library-delete.service';

const T = 't1';
const ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-21T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const coord: AuthUser = {
  userId: 'u1',
  tenantId: T,
  tenantSlug: 'demo',
  email: 'a@b.c',
  role: AdminUserRole.TENANT_MEMBER,
  status: AdminUserStatus.ACTIVE,
  permissions: { MEDIA: 'EDIT', MEDIA_ADMIN: 'EDIT' },
};

type Row = Record<string, any>;
const ARCHIVED: Row = {
  id: ID,
  tenantId: T,
  inLibrary: true,
  status: 'ACTIVE',
  source: 'TEAM',
  title: 'Culto de domingo',
  originalName: 'culto.jpg',
  sizeBytes: 8421337n,
  creditName: 'Paula Ribeiro',
  storageKey: 'k/original',
  thumbKey: null,
  webKey: null,
  watermarkKey: null,
  archivedAt: new Date('2026-11-01T00:00:00Z'),
  reviewedAt: null,
};
const rejected = (id: string, daysAgo: number): Row => ({
  ...ARCHIVED,
  id,
  status: 'REJECTED',
  archivedAt: null,
  storageKey: `k/${id}`,
  reviewedAt: new Date(NOW.getTime() - daysAgo * DAY),
});

type Opts = { storageFails?: boolean; configured?: boolean; alreadyGone?: boolean };

function makeMany(rows: Row[], opts: Opts = {}) {
  const steps: string[] = [];
  const audits: Row[] = [];
  const deletedIds: string[] = [];
  const covers: string[] = [];
  const prisma = {
    mediaAsset: {
      findMany: async ({ where, take }: Row) =>
        rows
          .filter(
            (r) =>
              r.status === where.status &&
              r.inLibrary === where.inLibrary &&
              !where.source.notIn.includes(r.source) &&
              r.reviewedAt && r.reviewedAt < where.reviewedAt.lt,
          )
          .slice(0, take),
    },
    $transaction: async (fn: (tx: Row) => unknown) =>
      fn({
        mediaCollection: { updateMany: async ({ where }: Row) => void covers.push(where.coverAssetId) },
        mediaAsset: {
          deleteMany: async ({ where }: Row) => {
            steps.push('db:delete');
            if (opts.alreadyGone) return { count: 0 };
            deletedIds.push(where.id);
            return { count: 1 };
          },
        },
      }),
  };
  const library = {
    findInLibraryOrThrow: async (tenantId: string, id: string) => {
      const r = rows.find((x) => x.id === id && x.tenantId === tenantId && x.inLibrary);
      if (!r) throw new NotFoundException('Arquivo não encontrado.');
      return r;
    },
  };
  const storage = {
    isConfigured: () => opts.configured ?? true,
    deletePrivateObject: async (key: string) => {
      if (opts.storageFails) throw new InternalServerErrorException('falhou');
      steps.push('storage:' + key);
    },
  };
  const audit = {
    record: async (input: Row) => {
      steps.push('audit:' + input.action);
      audits.push(input);
    },
  };
  const routines = { register: () => undefined };
  const svc = new LibraryDeleteService(prisma as never, library as never, storage as never, audit as never, routines as never);
  return { svc, steps, audits, deletedIds, covers };
}
const make = (row: Row | null, opts?: Opts) => makeMany(row ? [row] : [], opts);

test('excluir de vez: apaga os objetos, depois o registro, e audita nome, tamanho e crédito', async () => {
  const { svc, steps, audits, covers } = make({ ...ARCHIVED, thumbKey: 't', webKey: 'w', watermarkKey: null });
  await svc.deleteForever(coord, ID);
  assert.deepEqual(steps, ['storage:' + ARCHIVED.storageKey, 'storage:t', 'storage:w', 'db:delete', 'audit:DELETE']);
  assert.deepEqual(audits[0].before, { title: ARCHIVED.title, originalName: ARCHIVED.originalName, sizeBytes: 8421337, creditName: 'Paula Ribeiro' });
  assert.deepEqual(audits[0].actor, { id: 'u1' });
  assert.deepEqual(covers, [ID]);
});

test('o bucket falhou: erro, o registro fica e nada é auditado', async () => {
  const { svc, steps } = make(ARCHIVED, { storageFails: true });
  await assert.rejects(svc.deleteForever(coord, ID), InternalServerErrorException);
  assert.ok(!steps.includes('db:delete') && !steps.includes('audit:DELETE'));
});

test('só arquivado, recusado ou com falha; preso a entrega ou a álbum: 409; fora do acervo: 404', async () => {
  for (const row of [{ ...ARCHIVED, archivedAt: null }, { ...ARCHIVED, source: 'TASK' }, { ...ARCHIVED, source: 'ALBUM' }]) {
    await assert.rejects(make(row).svc.deleteForever(coord, ID), ConflictException);
  }
  await assert.rejects(make(null).svc.deleteForever(coord, ID), NotFoundException);
  await make({ ...ARCHIVED, archivedAt: null, status: 'FAILED' }).svc.deleteForever(coord, ID);
});

test('rotina: recusado há 31 dias é apagado; há 29 dias fica', async () => {
  const { svc, deletedIds, audits } = makeMany([rejected('old', 31), rejected('new', 29)]);
  assert.deepEqual([await svc.purgeRejected(NOW), deletedIds], [1, ['old']]);
  assert.equal(audits[0].actor, null);
  assert.deepEqual(audits[0].meta, { reason: 'REJECTED_30_DAYS' });
});

test('rotina: sem bucket não toca em nada; erro num arquivo não para a rodada', async () => {
  const off = makeMany([rejected('old', 31)], { configured: false });
  assert.equal(await off.svc.purgeRejected(NOW), 0);
  assert.deepEqual(off.steps, []);

  const warn = Logger.prototype.warn;
  Logger.prototype.warn = () => undefined;
  try {
    const bad = makeMany([rejected('a', 40), rejected('b', 40)], { storageFails: true });
    assert.equal(await bad.svc.purgeRejected(NOW), 0);
  } finally {
    Logger.prototype.warn = warn;
  }
});

test('corrida com a rotina: o registro já tinha sumido, então não audita de novo', async () => {
  const { svc, steps, audits } = make(ARCHIVED, { alreadyGone: true });
  await svc.deleteForever(coord, ID);
  assert.deepEqual(steps, ['storage:' + ARCHIVED.storageKey, 'db:delete']);
  assert.equal(audits.length, 0);

  const purge = makeMany([rejected('old', 31)], { alreadyGone: true });
  assert.equal(await purge.svc.purgeRejected(NOW), 0);
  assert.equal(purge.audits.length, 0);
});
