import assert from 'node:assert/strict';
import test from 'node:test';
import { Logger } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';
import sharp from 'sharp';
import { MEDIA_JOB_PROCESS_ASSET } from '../upload/media-upload.types';
import { MediaJobRegistry } from '../worker/media-job.registry';
import type { MediaWatermarkOptions } from '../worker/media-watermark.registry';
import { ProcessAssetHandler } from './process-asset.handler';

Logger.overrideLogger(false);

const TENANT = '22222222-2222-4222-8222-222222222222';
const ASSET = '33333333-3333-4333-8333-333333333333';
const KEY = `tenants/${TENANT}/media/original/a.jpg`;
const VIDEO_KEY = `tenants/${TENANT}/media/original/v.mp4`;
const POSTER_KEY = `tenants/${TENANT}/media/thumb/poster.webp`;

type Row = Record<string, any>;
type Range = { start: number; end: number };

async function photo(o: { width: number; height: number }): Promise<Buffer> {
  return sharp({ create: { width: o.width, height: o.height, channels: 3, background: { r: 90, g: 140, b: 200 } } })
    .jpeg()
    .toBuffer();
}

function processing(over: Row = {}): Row {
  return {
    id: ASSET,
    tenantId: TENANT,
    status: 'PROCESSING',
    source: 'TEAM',
    storageKey: KEY,
    sizeBytes: undefined,
    thumbKey: null,
    webKey: null,
    watermarkKey: null,
    width: null,
    height: null,
    capturedAt: null,
    cameraModel: null,
    processingError: null,
    reviewedAt: null,
    ...over,
  };
}

function job(payload: unknown = { watermark: false }): MediaJob {
  return { id: 'j1', tenantId: TENANT, type: MEDIA_JOB_PROCESS_ASSET, assetId: ASSET, payload } as unknown as MediaJob;
}

function pick(row: Row, ...keys: string[]): Row {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => row[k] === v);
}

function build(opts: {
  asset: Row;
  object?: Buffer;
  watermark?: MediaWatermarkOptions;
  logo?: Buffer;
  onPut?: (assets: Row[]) => void;
}) {
  const objects = new Map<string, Buffer>();
  if (opts.object) objects.set(opts.asset.storageKey, opts.object);
  if (opts.asset.sizeBytes === undefined) opts.asset.sizeBytes = BigInt(opts.object?.length ?? 0);
  const assets: Row[] = [opts.asset];
  const deleted: string[] = [];
  const reads: { key: string; range?: Range }[] = [];
  const providerCalls: string[] = [];
  let n = 0;
  const storage = {
    getPrivateObject: async (key: string, range?: Range) => {
      reads.push({ key, range });
      const body = objects.get(key);
      if (!body) return null;
      return range ? body.subarray(range.start, range.end + 1) : body;
    },
    putPrivateObject: async (input: { tenantId: string; folder: string; ext: string; body: Buffer }) => {
      const key = `tenants/${input.tenantId}/${input.folder}/v${++n}.${input.ext}`;
      objects.set(key, input.body);
      opts.onPut?.(assets);
      return { key };
    },
    deletePrivateObject: async (key: string) => {
      deleted.push(key);
      objects.delete(key);
    },
  };
  const prisma = {
    mediaAsset: {
      findFirst: async ({ where }: { where: Row }) => {
        const row = assets.find((r) => matches(r, where));
        return row ? { ...row } : null;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = assets.filter((r) => matches(r, where));
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      },
    },
  };
  if (opts.logo) objects.set(`tenants/${TENANT}/media/brand/logo.png`, opts.logo);
  const watermarks = {
    resolve: async (tenantId: string) => {
      providerCalls.push(tenantId);
      return opts.watermark ?? { text: 'Igreja Exemplo', opacity: 30 };
    },
  };
  const jobs = new MediaJobRegistry();
  const handler = new ProcessAssetHandler(prisma as never, storage as never, jobs, watermarks as never);
  handler.onModuleInit();
  return { handler, jobs, assets, deleted, reads, objects, providerCalls };
}

test('executável renomeado para .jpg termina FAILED e o objeto some', async () => {
  const { handler, assets, deleted } = build({ asset: processing({ storageKey: KEY }), object: Buffer.from('4d5a9000', 'hex') });
  await handler.handle(job());
  assert.deepEqual(pick(assets[0], 'status', 'processingError'), { status: 'FAILED', processingError: 'Arquivo não é do tipo informado.' });
  assert.deepEqual(deleted, [KEY]);
});

test('imagem do painel termina ACTIVE com miniatura e web; a de link, IN_REVIEW', async () => {
  const a = build({ asset: processing({ source: 'TEAM' }), object: await photo({ width: 3000, height: 2000 }) });
  await a.handler.handle(job());
  assert.deepEqual(pick(a.assets[0], 'status', 'width', 'height', 'watermarkKey'), { status: 'ACTIVE', width: 3000, height: 2000, watermarkKey: null });
  assert.match(a.assets[0].thumbKey, /\/media\/thumb\/.+\.webp$/);
  assert.match(a.assets[0].webKey, /\/media\/web\/.+\.jpg$/);
  const b = build({ asset: processing({ source: 'UPLOAD_LINK' }), object: await photo({ width: 100, height: 100 }) });
  await b.handler.handle(job());
  assert.equal(b.assets[0].status, 'IN_REVIEW');
});

test('arquivo de link já aprovado volta a ACTIVE ao ser reprocessado, sem passar pela moderação de novo', async () => {
  const { handler, assets } = build({
    asset: processing({ source: 'UPLOAD_LINK', reviewedAt: new Date('2026-12-18T15:00:00Z') }),
    object: await photo({ width: 100, height: 100 }),
  });
  await handler.handle(job());
  assert.equal(assets[0].status, 'ACTIVE');
});

test('payload.watermark gera a prévia com as opções do provedor', async () => {
  const logo = await sharp({ create: { width: 80, height: 40, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer();
  const { handler, assets, providerCalls, objects, jobs } = build({
    asset: processing(),
    object: await photo({ width: 1600, height: 1200 }),
    watermark: { text: 'Igreja & Cia', opacity: 40, logoKey: `tenants/${TENANT}/media/brand/logo.png` },
    logo,
  });
  await handler.handle(job({ watermark: true }));
  assert.match(assets[0].watermarkKey, /\/media\/watermark\/.+\.jpg$/);
  assert.deepEqual(providerCalls, [TENANT]);
  const meta = await sharp(objects.get(assets[0].watermarkKey)!).metadata();
  assert.deepEqual([meta.format, meta.width], ['jpeg', 1280]);
  assert.equal(jobs.get(MEDIA_JOB_PROCESS_ASSET)?.timeoutMs, 120_000);
});

test('vídeo só confere e ativa, sem baixar o arquivo inteiro', async () => {
  const mp4 = Buffer.alloc(8192);
  mp4.write('ftypisom', 4, 'latin1');
  const { handler, assets, reads, deleted } = build({
    asset: processing({ storageKey: VIDEO_KEY, thumbKey: POSTER_KEY }),
    object: mp4,
  });
  await handler.handle(job());
  assert.ok(reads.length > 0 && reads.every((r) => r.range !== undefined));
  assert.equal(assets[0].status, 'ACTIVE');
  assert.equal(assets[0].thumbKey, POSTER_KEY);
  assert.deepEqual(deleted, []);
});

test('arquivo cancelado durante o processamento: as variantes gravadas são apagadas', async () => {
  const { handler, assets, deleted } = build({
    asset: processing(),
    object: await photo({ width: 800, height: 600 }),
    // O cancelamento tira o arquivo de PROCESSING enquanto o worker grava as variantes.
    onPut: (rows) => { rows[0].status = 'UPLOADING'; },
  });
  await handler.handle(job());
  assert.equal(assets[0].status, 'UPLOADING');
  assert.equal(deleted.length, 2);
  assert.match(deleted[0], /\/media\/thumb\/.+\.webp$/);
  assert.match(deleted[1], /\/media\/web\/.+\.jpg$/);
});

test('imagem: o download vem limitado ao tamanho conferido', async () => {
  const original = await photo({ width: 400, height: 300 });
  const { handler, assets, reads } = build({ asset: processing(), object: original });
  await handler.handle(job());
  assert.equal(assets[0].status, 'ACTIVE');
  const full = reads.filter((r) => r.key === KEY && r.range?.end !== 4095);
  assert.deepEqual(full, [{ key: KEY, range: { start: 0, end: original.length - 1 } }]);
  assert.ok(reads.filter((r) => r.key === KEY).every((r) => r.range !== undefined));
});

test('objeto que sumiu do armazenamento termina FAILED com aviso para enviar de novo', async () => {
  const { handler, assets } = build({ asset: processing({ sizeBytes: 10n }) });
  await handler.handle(job());
  assert.deepEqual(pick(assets[0], 'status', 'processingError'), {
    status: 'FAILED',
    processingError: 'O arquivo não está mais no armazenamento. Envie de novo.',
  });
});
