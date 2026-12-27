import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { MediaUploadService } from './media-upload.service';
import type { MediaUploadContext, MediaUploadFileInput } from './media-upload.types';
import { MB } from './media-file-types';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';

type Rec = Record<string, unknown>;

function pick(obj: Rec, ...keys: string[]): Rec {
  return Object.fromEntries(keys.map((k) => [k, obj[k]]));
}

function match(rec: Rec, where: Rec): boolean {
  return Object.entries(where).every(([k, v]) => rec[k] === v);
}

function ctx(o: Partial<MediaUploadContext> = {}): MediaUploadContext {
  return {
    tenantId: TENANT,
    source: 'TEAM',
    inLibrary: true,
    uploadedBy: { id: 'u1', name: 'Equipe' },
    collectionId: null,
    ...o,
  };
}

function file(o: Partial<MediaUploadFileInput> = {}): MediaUploadFileInput {
  return { fileName: 'IMG_4821.jpg', contentType: 'image/jpeg', sizeBytes: 8421337, ...o };
}

function uploading(o: Rec = {}): Rec {
  return {
    id: 'as1',
    tenantId: TENANT,
    kind: 'PHOTO',
    status: 'UPLOADING',
    source: 'TEAM',
    inLibrary: true,
    title: 'IMG_4821',
    originalName: 'IMG_4821.jpg',
    contentType: 'image/jpeg',
    sizeBytes: BigInt(8421337),
    storageKey: `tenants/${TENANT}/media/original/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`,
    thumbKey: null,
    etag: null,
    multipartUploadId: null,
    uploadBatchId: null,
    ...o,
  };
}

type BuildOpts = {
  assets?: Rec[];
  head?: { sizeBytes: number; contentType: string | null; etag: string | null };
  uploadedParts?: number[];
  storageDown?: boolean;
  /** O registro sai de UPLOADING entre a leitura e a reivindicação do `cancel`. */
  claimLost?: boolean;
  /** O registro some (cancelado) entre a leitura e o `updateMany` do `complete`. */
  vanishOnUpdate?: boolean;
  deleteFails?: boolean;
  /** A cópia do original não acha o objeto conferido (trocado ou já movido). */
  copyMissing?: boolean;
  /** Corre no meio da cópia, para simular outra chamada. */
  duringCopy?: (assets: Rec[]) => void;
};

function build(opts: BuildOpts = {}) {
  const assets: Rec[] = [...(opts.assets ?? [])];
  const jobs: Rec[] = [];
  const deleted: string[] = [];
  const completed: Rec[] = [];
  const aborted: string[] = [];
  const signed: number[] = [];
  const uploadInputs: Rec[] = [];
  const copies: { from: string; etag: string; to: string }[] = [];

  const prisma = {
    mediaAsset: {
      create: async ({ data }: { data: Rec }) => {
        const rec = { id: `as${assets.length + 1}`, thumbKey: null, etag: null, ...data };
        assets.push(rec);
        return rec;
      },
      findFirst: async ({ where }: { where: Rec }) => assets.find((a) => match(a, where)) ?? null,
      updateMany: async ({ where, data }: { where: Rec; data: Rec }) => {
        if (opts.vanishOnUpdate) {
          assets.length = 0;
          return { count: 0 };
        }
        let count = 0;
        for (const a of assets) {
          if (match(a, where)) {
            Object.assign(a, data);
            count++;
          }
        }
        return { count };
      },
      deleteMany: async ({ where }: { where: Rec }) => {
        if (opts.claimLost) {
          for (const a of assets) a.status = 'PROCESSING';
          return { count: 0 };
        }
        let count = 0;
        for (let i = assets.length - 1; i >= 0; i--) {
          if (match(assets[i], where)) {
            assets.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    mediaCollection: { findFirst: async () => null },
    adminUser: { findUnique: async () => ({ name: 'Equipe', email: 'equipe@exemplo.com' }) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };

  const down = () => {
    if (opts.storageDown) throw new ServiceUnavailableException('Armazenamento privado não configurado.');
  };
  const key = (tenantId: string, folder: string, ext: string) => `tenants/${tenantId}/${folder}/${randomUUID()}.${ext}`;
  const storage = {
    createUploadUrl: async (i: { tenantId: string; folder: string; ext: string }) => {
      uploadInputs.push(i);
      down();
      const k = key(i.tenantId, i.folder, i.ext);
      return { key: k, url: `https://r2.exemplo/${k}?put` };
    },
    createMultipartUpload: async (i: { tenantId: string; folder: string; ext: string }) => {
      down();
      return { key: key(i.tenantId, i.folder, i.ext), uploadId: 'up-novo' };
    },
    signUploadPart: async (_k: string, _u: string, n: number) => {
      signed.push(n);
      return `https://r2.exemplo/parte/${n}`;
    },
    listUploadedParts: async () => (opts.uploadedParts ?? []).map((n) => ({ number: n, etag: `e${n}`, sizeBytes: 16 * MB })),
    completeMultipartUpload: async (k: string, u: string, parts: unknown[]) => {
      completed.push({ k, u, parts });
    },
    abortMultipartUpload: async (k: string) => {
      aborted.push(k);
    },
    headPrivateObject: async () => opts.head ?? null,
    copyPrivateObject: async (i: { fromKey: string; etag: string; tenantId: string; folder: string; ext: string }) => {
      opts.duringCopy?.(assets);
      if (opts.copyMissing) return null;
      const to = key(i.tenantId, i.folder, i.ext);
      copies.push({ from: i.fromKey, etag: i.etag, to });
      return { key: to };
    },
    deletePrivateObject: async (k: string) => {
      if (opts.deleteFails) throw new Error('R2 fora do ar');
      deleted.push(k);
    },
    putPrivateObject: async (i: { tenantId: string; folder: string; ext: string }) => ({ key: key(i.tenantId, i.folder, i.ext) }),
  };

  const jobsSvc = {
    enqueue: async (input: Rec) => {
      jobs.push(input);
      return { id: `job${jobs.length}` };
    },
  };

  const svc = new MediaUploadService(prisma as never, storage as never, jobsSvc as never);
  return { svc, assets, jobs, deleted, completed, aborted, signed, uploadInputs, copies };
}

test('begin: até 64 MB abre envio simples e grava o arquivo em UPLOADING', async () => {
  const { svc, assets } = build();
  const r = await svc.begin(ctx(), file({ sizeBytes: 64 * MB }));
  assert.equal(r.mode, 'single');
  assert.deepEqual(pick(assets[0], 'status', 'kind', 'source', 'inLibrary', 'title', 'contentType'),
    { status: 'UPLOADING', kind: 'PHOTO', source: 'TEAM', inLibrary: true, title: 'IMG_4821', contentType: 'image/jpeg' });
  assert.match(assets[0].storageKey as string, /\/media\/original\/[0-9a-f-]{36}\.jpg$/);
});
test('begin com exactSize: o tamanho declarado vai para a URL de envio; sem ele, não vai', async () => {
  const locked = build();
  await locked.svc.begin(ctx({ exactSize: true }), file({ sizeBytes: 1024 }));
  assert.equal(locked.uploadInputs[0].contentLength, 1024);
  const free = build();
  await free.svc.begin(ctx(), file());
  assert.equal('contentLength' in free.uploadInputs[0], false);
});
test('begin: contentType genérico é aceito pela extensão; sem bucket, 503 e nada é gravado', async () => {
  const { svc, assets } = build();
  await svc.begin(ctx(), file({ fileName: 'arte.psd', contentType: 'application/octet-stream', sizeBytes: 10 * MB }));
  assert.deepEqual(pick(assets[0], 'kind', 'contentType'), { kind: 'DOCUMENT', contentType: 'image/vnd.adobe.photoshop' });
  const down = build({ storageDown: true });
  await assert.rejects(down.svc.begin(ctx(), file()), ServiceUnavailableException);
  assert.equal(down.assets.length, 0);
});
test('begin: recusas', async () => {
  const { svc } = build();
  await assert.rejects(svc.begin(ctx(), file({ fileName: 'a.exe' })), BadRequestException);
  await assert.rejects(svc.begin(ctx(), file({ fileName: 'a.heic' })), { message: 'Envie em JPEG.' });
  await assert.rejects(svc.begin(ctx(), file({ sizeBytes: 64 * MB + 1 })), PayloadTooLargeException);
  await assert.rejects(svc.begin(ctx({ limits: { maxBytes: { IMAGE: 20 * MB } } }), file({ sizeBytes: 21 * MB })), PayloadTooLargeException);
  await assert.rejects(svc.begin(ctx({ limits: { accept: ['pdf'] } }), file()), BadRequestException);
  await assert.rejects(svc.begin(ctx(), file({ fileName: 'a.mp4', contentType: 'video/mp4', kind: 'PHOTO' })), BadRequestException);
});
test('complete: confere, passa para PROCESSING e cria um job só', async () => {
  const { svc, assets, jobs } = build({ assets: [uploading()], head: { sizeBytes: 8421337, contentType: 'image/jpeg', etag: 'abc' } });
  assert.equal((await svc.complete(ctx({ watermark: true }), 'as1')).status, 'PROCESSING');
  await svc.complete(ctx({ watermark: true }), 'as1');
  assert.deepEqual(jobs.map((j) => [j.type, j.assetId, j.payload]), [['PROCESS_ASSET', 'as1', { watermark: true }]]);
  assert.equal(assets[0].etag, 'abc');
});
test('complete: tamanho real diferente apaga o objeto e responde 422', async () => {
  const { svc, assets, deleted } = build({ assets: [uploading()], head: { sizeBytes: 999, contentType: 'image/jpeg', etag: 'x' } });
  await assert.rejects(svc.complete(ctx(), 'as1'), UnprocessableEntityException);
  assert.deepEqual([deleted, assets.length], [[uploading().storageKey], 0]);
});
test('complete em partes com parte faltando: 409 e nada é apagado', async () => {
  const { svc, assets, deleted, completed } = build({ assets: [uploading({ sizeBytes: BigInt(80 * MB), multipartUploadId: 'up1' })], uploadedParts: [1, 2, 3, 5] });
  await assert.rejects(svc.complete(ctx(), 'as1'), ConflictException);
  assert.deepEqual([deleted.length, completed.length, assets[0].status], [0, 0, 'UPLOADING']);
});
test('arquivo de outra igreja, de outra origem ou de outro lote: 404', async () => {
  const { svc } = build({ assets: [uploading({ source: 'UPLOAD_LINK', uploadBatchId: 'lote-1' })] });
  for (const c of [ctx(), ctx({ tenantId: OTHER_TENANT, source: 'UPLOAD_LINK' }), ctx({ source: 'UPLOAD_LINK', uploadBatchId: 'lote-2' })])
    await assert.rejects(svc.complete(c, 'as1'), NotFoundException);
});

test('begin: acima de 64 MB abre em partes de 16 MB', async () => {
  const { svc, assets } = build();
  const r = await svc.begin(ctx(), file({ fileName: 'culto.mp4', contentType: 'video/mp4', sizeBytes: 1040187392 }));
  assert.deepEqual(pick(r as unknown as Rec, 'mode', 'partSizeBytes', 'partCount'), { mode: 'multipart', partSizeBytes: 16777216, partCount: 62 });
  assert.equal(r.assetId, assets[0].id);
  assert.deepEqual(pick(assets[0], 'kind', 'multipartUploadId', 'title'), { kind: 'VIDEO', multipartUploadId: 'up-novo', title: 'culto' });
  assert.equal('storageKey' in r || 'multipartUploadId' in r || 'uploadId' in r, false);
});

test('parts: informa as que já chegaram e assina só as que faltam', async () => {
  const video = uploading({ kind: 'VIDEO', originalName: 'culto.mp4', contentType: 'video/mp4', sizeBytes: BigInt(80 * MB), multipartUploadId: 'up1' });
  const { svc, signed } = build({ assets: [video], uploadedParts: [1, 2] });
  const r = await svc.parts(ctx(), 'as1', [1, 2, 3, 4]);
  assert.deepEqual(r.uploaded, [{ number: 1, etag: 'e1' }, { number: 2, etag: 'e2' }]);
  assert.deepEqual(r.urls.map((u) => u.number), [3, 4]);
  assert.deepEqual(signed, [3, 4]);
  const single = build({ assets: [uploading()] });
  await assert.rejects(single.svc.parts(ctx(), 'as1', [1]), ConflictException);
});

test('cancel aborta, apaga e some; fora de UPLOADING, 409', async () => {
  const video = uploading({ kind: 'VIDEO', originalName: 'culto.mp4', sizeBytes: BigInt(80 * MB), multipartUploadId: 'up1', thumbKey: `tenants/${TENANT}/media/thumb/t.jpg` });
  const { svc, assets, deleted, aborted } = build({ assets: [video] });
  await svc.cancel(ctx(), 'as1');
  assert.deepEqual(aborted, [video.storageKey]);
  assert.deepEqual(deleted.sort(), [video.storageKey, video.thumbKey].sort());
  assert.equal(assets.length, 0);
  const done = build({ assets: [uploading({ status: 'PROCESSING' })] });
  await assert.rejects(done.svc.cancel(ctx(), 'as1'), { message: 'Este envio já foi concluído.' });
  assert.equal(done.assets.length, 1);
});

test('poster: só vídeo; guarda em media/thumb', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  const photo = build({ assets: [uploading()] });
  await assert.rejects(photo.svc.poster(ctx(), 'as1', { buffer: jpeg }), UnprocessableEntityException);
  const oldThumb = `tenants/${TENANT}/media/thumb/antiga.jpg`;
  const { svc, assets, deleted } = build({ assets: [uploading({ kind: 'VIDEO', originalName: 'culto.mp4', thumbKey: oldThumb })] });
  await svc.poster(ctx(), 'as1', { buffer: jpeg });
  assert.match(assets[0].thumbKey as string, /\/media\/thumb\//);
  assert.notEqual(assets[0].thumbKey, oldThumb);
  assert.deepEqual(deleted, [oldThumb]);
  await assert.rejects(svc.poster(ctx(), 'as1', { buffer: Buffer.from('não é imagem') }), BadRequestException);
});

test('cancel perde a corrida para o complete: 409 e nada é apagado no storage', async () => {
  const { svc, deleted, aborted } = build({ assets: [uploading({ multipartUploadId: 'up1', sizeBytes: BigInt(80 * MB) })], claimLost: true });
  await assert.rejects(svc.cancel(ctx(), 'as1'), { message: 'Este envio já foi concluído.' });
  await assert.rejects(build({ assets: [uploading()], claimLost: true }).svc.cancel(ctx(), 'as1'), ConflictException);
  assert.deepEqual([deleted.length, aborted.length], [0, 0]);
});

test('cancel: falha do storage depois de reivindicar não falha o cancelamento', async () => {
  Logger.overrideLogger(false);
  try {
    const { svc, assets } = build({ assets: [uploading({ thumbKey: `tenants/${TENANT}/media/thumb/t.jpg` })], deleteFails: true });
    await svc.cancel(ctx(), 'as1');
    assert.equal(assets.length, 0);
  } finally {
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose', 'fatal']);
  }
});

test('complete: registro cancelado no meio responde 404 e não cria job', async () => {
  const { svc, jobs } = build({ assets: [uploading()], head: { sizeBytes: 8421337, contentType: 'image/jpeg', etag: 'abc' }, vanishOnUpdate: true });
  await assert.rejects(svc.complete(ctx(), 'as1'), { message: 'Arquivo não encontrado.' });
  assert.equal(jobs.length, 0);
});

const HEAD = { sizeBytes: 8421337, contentType: 'image/jpeg', etag: 'abc' };
const PUBLIC = ctx({ exactSize: true });

test('complete de rota pública: o arquivo passa para uma chave que a URL de envio não alcança', async () => {
  const { svc, assets, copies, deleted, jobs } = build({ assets: [uploading()], head: HEAD });
  const original = uploading().storageKey as string;
  assert.equal((await svc.complete(PUBLIC, 'as1')).status, 'PROCESSING');
  assert.deepEqual([copies.length, copies[0].from, copies[0].etag], [1, original, 'abc']);
  assert.notEqual(assets[0].storageKey, original);
  assert.equal(assets[0].storageKey, copies[0].to);
  assert.match(copies[0].to, /\/media\/original\/[0-9a-f-]{36}\.jpg$/);
  assert.deepEqual([deleted, jobs.length], [[original], 1]);
});
test('complete de rota pública: conteúdo trocado entre a conferência e a cópia responde 409 e segue em envio', async () => {
  const { svc, assets, jobs, deleted } = build({ assets: [uploading()], head: HEAD, copyMissing: true });
  await assert.rejects(svc.complete(PUBLIC, 'as1'), ConflictException);
  assert.deepEqual([assets[0].status, jobs.length, deleted.length], ['UPLOADING', 0, 0]);
});
test('complete de rota pública repetido ao mesmo tempo: quem perde devolve o registro e apaga só a sua cópia', async () => {
  const wins = (assets: Rec[]) => Object.assign(assets[0], { status: 'PROCESSING', storageKey: 'chave-do-vencedor' });
  const sumiu = build({ assets: [uploading()], head: HEAD, copyMissing: true, duringCopy: wins });
  assert.equal((await sumiu.svc.complete(PUBLIC, 'as1')).status, 'PROCESSING');
  const copiou = build({ assets: [uploading()], head: HEAD, duringCopy: wins });
  assert.equal((await copiou.svc.complete(PUBLIC, 'as1')).storageKey, 'chave-do-vencedor');
  assert.deepEqual([copiou.deleted, copiou.jobs.length], [[copiou.copies[0].to], 0]);
});
test('complete do painel e o envio em partes não copiam: o autor tem login ou a sessão de partes já morreu', async () => {
  const painel = build({ assets: [uploading()], head: HEAD });
  await painel.svc.complete(ctx(), 'as1');
  const partes = build({ assets: [uploading({ multipartUploadId: 'up1' })], head: HEAD });
  await partes.svc.complete(PUBLIC, 'as1');
  assert.deepEqual([painel.copies.length, painel.deleted.length, partes.copies.length], [0, 0, 0]);
});
