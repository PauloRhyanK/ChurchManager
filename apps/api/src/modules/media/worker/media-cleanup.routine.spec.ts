import assert from 'node:assert/strict';
import test from 'node:test';
import { Logger } from '@nestjs/common';
import { MediaCleanupRoutine } from './media-cleanup.routine';
import { MediaRoutineRegistry } from './media-routine.registry';

Logger.overrideLogger(false);

const NOW = new Date('2026-12-20T12:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const KEY = 'tenants/22222222-2222-4222-8222-222222222222/media/original/a.jpg';

type Row = Record<string, unknown>;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && 'lt' in cond) {
      return (row[key] as Date | null) !== null && (row[key] as Date).getTime() < (cond as { lt: Date }).lt.getTime();
    }
    return row[key] === cond;
  });
}

function table(rows: Row[]) {
  return {
    findMany: async ({ where, take }: { where: Row; take?: number }) =>
      rows.filter((r) => matches(r, where)).slice(0, take).map((r) => ({ ...r })),
    deleteMany: async ({ where }: { where: Row }) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
  };
}

function build(opts: { assets?: Row[]; jobs?: Row[] } = {}) {
  const assets = opts.assets ?? [];
  const jobs = opts.jobs ?? [];
  const calls = { abort: [] as string[][], del: [] as string[] };
  const storage = {
    isConfigured: () => true,
    abortMultipartUpload: async (key: string, uploadId: string) => { calls.abort.push([key, uploadId]); },
    deletePrivateObject: async (key: string) => { calls.del.push(key); },
  };
  const prisma = { mediaAsset: table(assets), mediaJob: table(jobs) };
  const routines = new MediaRoutineRegistry();
  const routine = new MediaCleanupRoutine(prisma as never, storage as never, routines);
  routine.onModuleInit();
  return { routine, routines, assets, jobs, calls };
}

test('envio parado há 25 h é abortado e apagado; o de 23 h fica', async () => {
  const { routine, routines, assets, calls } = build({
    assets: [
      { id: 'a1', status: 'UPLOADING', createdAt: ago(25 * HOUR), storageKey: KEY, thumbKey: null, multipartUploadId: 'up-1' },
      { id: 'a2', status: 'UPLOADING', createdAt: ago(23 * HOUR), storageKey: `${KEY}2`, thumbKey: null, multipartUploadId: null },
    ],
  });
  await routine.run(NOW);
  assert.deepEqual(calls.abort, [[KEY, 'up-1']]);
  assert.deepEqual(calls.del, [KEY]);
  assert.deepEqual(assets.map((a) => a.id), ['a2']);
  assert.deepEqual(routines.list().map((r) => [r.name, r.everyMinutes]), [['media-cleanup', 30]]);
});

test('job DONE de 8 dias some; o de 6 dias e o FAILED ficam', async () => {
  const { routine, jobs } = build({
    jobs: [
      { id: 'velho', status: 'DONE', finishedAt: ago(8 * DAY) },
      { id: 'novo', status: 'DONE', finishedAt: ago(6 * DAY) },
      { id: 'falhou', status: 'FAILED', finishedAt: ago(8 * DAY) },
    ],
  });
  await routine.run(NOW);
  assert.deepEqual(jobs.map((j) => j.id), ['novo', 'falhou']);
});
