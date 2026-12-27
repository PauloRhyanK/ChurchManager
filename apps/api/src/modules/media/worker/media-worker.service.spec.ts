import assert from 'node:assert/strict';
import test from 'node:test';
import { Logger } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';
import { MediaJobRegistry } from './media-job.registry';
import { MediaRoutineRegistry } from './media-routine.registry';
import { MEDIA_PROCESSING_FAILED_MESSAGE, MediaWorkerService, readWorkerConcurrency } from './media-worker.service';

// As falhas de propósito vão para o log; aqui só interessam as asserções.
Logger.overrideLogger(false);

const TENANT = '22222222-2222-4222-8222-222222222222';
const ORIGIN = new Date('2026-12-20T12:00:00Z').getTime();

/** Relógio fixo: `at(ms)` é a hora de origem mais `ms`; `advance(ms)` anda o relógio. */
const clock = {
  offset: 0,
  now: () => new Date(ORIGIN + clock.offset),
  at: (ms: number) => new Date(ORIGIN + ms),
  advance: (ms: number) => {
    clock.offset += ms;
  },
};

function job(id: string, overrides: Partial<MediaJob> = {}): MediaJob {
  return {
    id,
    tenantId: TENANT,
    type: 'TEST',
    status: 'QUEUED',
    assetId: null,
    payload: null,
    attempts: 0,
    runAfter: clock.at(0),
    startedAt: null,
    finishedAt: null,
    error: null,
    createdAt: clock.at(0),
    ...overrides,
  };
}

const pick = (j: MediaJob) => ({ status: j.status, attempts: j.attempts, runAfter: j.runAfter });
const status = (jobs: MediaJob[], id: string) => jobs.find((j) => j.id === id)?.status;

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const time = (v: unknown) => (v instanceof Date ? v.getTime() : (v as number));

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; notIn?: unknown[]; lt?: unknown; lte?: unknown; gte?: unknown };
      if (c.in) return c.in.includes(row[key]);
      if (c.notIn) return !c.notIn.includes(row[key]);
      if ('lt' in c) return time(row[key]) < time(c.lt);
      if ('lte' in c) return time(row[key]) <= time(c.lte);
      if ('gte' in c) return time(row[key]) >= time(c.gte);
    }
    if (cond instanceof Date) return time(row[key]) === cond.getTime();
    return row[key] === cond;
  });
}

function apply(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && 'increment' in value) {
      row[key] = (row[key] as number) + (value as { increment: number }).increment;
    } else {
      row[key] = value;
    }
  }
}

function table<T extends object>(rows: T[]) {
  const all = rows as unknown as Row[];
  return {
    findFirst: async ({ where, orderBy }: { where: Where; orderBy?: Array<Record<string, 'asc' | 'desc'>> }) => {
      const found = all.filter((r) => matches(r, where));
      found.sort((x, y) => {
        for (const order of orderBy ?? []) {
          const [[key, dir]] = Object.entries(order);
          const diff = time(x[key]) - time(y[key]);
          if (diff) return dir === 'asc' ? diff : -diff;
        }
        return 0;
      });
      return found[0] ? { ...found[0] } : null;
    },
    findMany: async ({ where }: { where: Where }) => all.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    updateMany: async ({ where, data }: { where: Where; data: Row }) => {
      const hit = all.filter((r) => matches(r, where));
      hit.forEach((r) => apply(r, data));
      return { count: hit.length };
    },
    deleteMany: async ({ where }: { where: Where }) => {
      const before = all.length;
      for (let i = all.length - 1; i >= 0; i--) if (matches(all[i], where)) all.splice(i, 1);
      return { count: before - all.length };
    },
  };
}

function build(
  opts: {
    jobs?: MediaJob[];
    assets?: Array<{ id: string; status: string; processingError: string | null }>;
    handler?: (job: MediaJob) => Promise<void>;
  } = {},
) {
  clock.offset = 0;
  const jobs = opts.jobs ?? [];
  const assets = opts.assets ?? [];
  const prisma = { mediaJob: table(jobs), mediaAsset: table(assets) };
  const registry = new MediaJobRegistry();
  const routines = new MediaRoutineRegistry();
  const ran: string[] = [];
  registry.register('TEST', async (j) => {
    ran.push(j.id);
    await (opts.handler ?? (async () => undefined))(j);
  });
  const worker = new MediaWorkerService(prisma as never, registry, routines);
  worker.now = clock.now;
  worker.concurrency = readWorkerConcurrency({});
  return { worker, jobs, assets, registry, routines, ran };
}

test('falha: 1 min, depois 5 min; na terceira o job e o arquivo em PROCESSING viram FAILED', async () => {
  const { worker, jobs, assets } = build({ jobs: [job('a', { assetId: 'as1' })], assets: [{ id: 'as1', status: 'PROCESSING', processingError: null }], handler: async () => { throw new Error('quebrou'); } });
  await worker.tick(); await worker.idle();
  assert.deepEqual(pick(jobs[0]), { status: 'QUEUED', attempts: 1, runAfter: clock.at(60_000) });
  clock.advance(60_000); await worker.tick(); await worker.idle();
  assert.deepEqual(pick(jobs[0]), { status: 'QUEUED', attempts: 2, runAfter: clock.at(360_000) });
  clock.advance(300_000); await worker.tick(); await worker.idle();
  assert.equal(jobs[0].status, 'FAILED');
  assert.deepEqual(assets[0], { id: 'as1', status: 'FAILED', processingError: MEDIA_PROCESSING_FAILED_MESSAGE });
});

test('ao subir: RUNNING volta para a fila; com 3 tentativas vira FAILED', async () => {
  const { worker, jobs } = build({ jobs: [job('a', { status: 'RUNNING', attempts: 1 }), job('b', { status: 'RUNNING', attempts: 3 })] });
  await worker.resetStuck();
  assert.deepEqual([status(jobs, 'a'), status(jobs, 'b')], ['QUEUED', 'FAILED']);
});

test('roda o job mais antigo que já pode rodar e marca DONE', async () => {
  const { worker, jobs, ran } = build({
    jobs: [
      job('b'),
      job('a', { runAfter: clock.at(-60_000), createdAt: clock.at(-60_000) }),
      job('c', { runAfter: clock.at(60_000) }),
    ],
  });
  await worker.tick(); await worker.idle();
  assert.deepEqual(ran, ['a', 'b']);
  assert.deepEqual([status(jobs, 'a'), status(jobs, 'b'), status(jobs, 'c')], ['DONE', 'DONE', 'QUEUED']);
});

test('arquivo ACTIVE não é tocado quando o job dele falha de vez', async () => {
  const { worker, jobs, assets } = build({
    jobs: [job('a', { assetId: 'as1' })],
    assets: [{ id: 'as1', status: 'ACTIVE', processingError: null }],
    handler: async () => { throw new Error('quebrou'); },
  });
  await worker.tick(); await worker.idle();
  clock.advance(60_000); await worker.tick(); await worker.idle();
  clock.advance(300_000); await worker.tick(); await worker.idle();
  assert.equal(jobs[0].status, 'FAILED');
  assert.equal(assets[0].status, 'ACTIVE');
  assert.equal(assets[0].processingError, null);
});

test('não passa de MEDIA_WORKER_CONCURRENCY jobs ao mesmo tempo', async () => {
  let release!: () => void;
  const preso = new Promise<void>((resolve) => { release = resolve; });
  const { worker, jobs } = build({
    jobs: ['a', 'b', 'c', 'd', 'e'].map((id) => job(id)),
    handler: () => preso,
  });
  await worker.tick();
  await worker.tick();
  const count = (s: string) => jobs.filter((j) => j.status === s).length;
  assert.deepEqual({ running: count('RUNNING'), queued: count('QUEUED') }, { running: 2, queued: 3 });
  release();
  await worker.idle();
});

test('estouro do tempo conta como falha; o tipo troca o limite ao se registrar', async () => {
  const { worker, jobs, registry } = build({ jobs: [job('a', { type: 'LENTO' })] });
  const nuncaTermina = () => new Promise<void>(() => undefined);
  registry.register('LENTO', nuncaTermina, { timeoutMs: 20 });
  assert.equal(registry.get('LENTO')?.timeoutMs, 20);
  await worker.tick(); await worker.idle();
  assert.deepEqual(pick(jobs[0]), { status: 'QUEUED', attempts: 1, runAfter: clock.at(60_000) });
  assert.match(jobs[0].error ?? '', /tempo/i);
});

test('rotina vencida roda uma vez por intervalo; erro numa não impede a outra', async () => {
  const { worker, routines } = build();
  let segunda = 0;
  routines.register('primeira', 30, async () => { throw new Error('rotina quebrou'); });
  routines.register('segunda', 30, async () => { segunda++; });
  await worker.tick();
  clock.advance(10 * 60_000); await worker.tick();
  clock.advance(19 * 60_000); await worker.tick();
  assert.equal(segunda, 1);
  clock.advance(60_000); await worker.tick();
  assert.equal(segunda, 2);
});

/** Handler que só termina quando o teste manda; `release()` solta o mais antigo ainda preso. */
function stuckHandler() {
  const pending: Array<() => void> = [];
  return {
    handler: () => new Promise<void>((resolve) => { pending.push(resolve); }),
    release: () => pending.shift()?.(),
    releaseAll: () => { while (pending.length) pending.shift()?.(); },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('handler que estoura o tempo continua ocupando a vaga até terminar de verdade', async () => {
  const { worker, jobs, registry } = build({ jobs: ['a', 'b', 'c'].map((id) => job(id, { type: 'PRESO' })) });
  const preso = stuckHandler();
  registry.register('PRESO', preso.handler, { timeoutMs: 20 });
  await worker.tick(); await worker.idle();
  assert.deepEqual(['a', 'b'].map((id) => pick(jobs.find((j) => j.id === id)!)), [
    { status: 'QUEUED', attempts: 1, runAfter: clock.at(60_000) },
    { status: 'QUEUED', attempts: 1, runAfter: clock.at(60_000) },
  ]);
  await worker.tick();
  assert.deepEqual({ status: status(jobs, 'c'), attempts: jobs.find((j) => j.id === 'c')!.attempts }, { status: 'QUEUED', attempts: 0 });
  preso.release(); await settle();
  await worker.tick();
  assert.equal(status(jobs, 'c'), 'RUNNING');
  preso.releaseAll(); await worker.idle(); preso.releaseAll(); await settle();
});

test('job com handler abandonado não é reivindicado de novo enquanto o handler antigo roda', async () => {
  const { worker, jobs, registry } = build({ jobs: [job('a', { type: 'PRESO' })] });
  const preso = stuckHandler();
  registry.register('PRESO', preso.handler, { timeoutMs: 20 });
  await worker.tick(); await worker.idle();
  clock.advance(61_000); await worker.tick();
  assert.deepEqual({ status: jobs[0].status, attempts: jobs[0].attempts }, { status: 'QUEUED', attempts: 1 });
  preso.release(); await settle();
  await worker.tick();
  assert.equal(jobs[0].attempts, 2);
  await worker.idle(); preso.releaseAll(); await settle();
});
