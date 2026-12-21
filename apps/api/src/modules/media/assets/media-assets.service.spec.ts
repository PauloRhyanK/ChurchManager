import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AdminUserRole, AdminUserStatus } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { MEDIA_MISSING_OBJECT_MESSAGE } from '../processing/process-asset.handler';
import { MediaAssetsService } from './media-assets.service';
import type { MediaAssetRow } from './media-asset.dto';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const HEAD = { sizeBytes: 8421337, contentType: 'image/jpeg', etag: 'abc' };

type Rec = Record<string, unknown>;

function pick(obj: Rec, ...keys: string[]): Rec {
  return Object.fromEntries(keys.map((k) => [k, obj[k]]));
}

function viewer(permissions: AuthUser['permissions'], tenantId = TENANT): AuthUser {
  return {
    userId: 'u1',
    tenantId,
    tenantSlug: 'demo',
    email: 'a@b.c',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}

function row(o: Rec = {}): MediaAssetRow {
  const at = new Date('2026-12-20T12:00:00Z');
  return {
    id: 'a1',
    tenantId: TENANT,
    kind: 'PHOTO',
    status: 'ACTIVE',
    usage: 'INTERNAL',
    source: 'TEAM',
    inLibrary: true,
    title: 'IMG_4821',
    description: null,
    originalName: 'IMG_4821.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 8421337n,
    storageKey: 'tenants/t/media/original/a.jpg',
    thumbKey: null,
    webKey: null,
    watermarkKey: 'tenants/t/media/watermark/a.jpg',
    etag: 'abc',
    width: 6000,
    height: 4000,
    durationSeconds: null,
    capturedAt: new Date('2026-11-14T22:42:00Z'),
    cameraModel: 'Canon EOS R6',
    collectionId: 'c1',
    ministryId: null,
    eventId: null,
    worshipServiceId: null,
    creditName: 'Fotógrafa de exemplo',
    creditContact: 'contato@exemplo.com',
    uploadLinkId: null,
    uploadBatchId: null,
    uploadedById: 'u1',
    uploadedByName: 'Ana',
    multipartUploadId: 'mp-segredo',
    processingError: null,
    reviewedById: null,
    reviewedAt: null,
    rejectReason: null,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
    collection: { id: 'c1', name: 'Retiro de jovens' },
    tags: [{ tag: { id: 't1', name: 'louvor' } }],
    ...o,
  } as unknown as MediaAssetRow;
}

type BuildOpts = {
  assets?: MediaAssetRow[];
  lastPayload?: unknown;
  head?: typeof HEAD | null;
  signFails?: boolean;
};

function build(opts: BuildOpts = {}) {
  const assets = [...(opts.assets ?? [])] as unknown as Rec[];
  const jobs: Rec[] = [];
  const audits: Rec[] = [];
  let signed = 0;

  const prisma = {
    mediaAsset: {
      findFirst: async ({ where }: { where: Rec }) =>
        assets.find((a) => a.id === where.id && a.tenantId === where.tenantId) ?? null,
      findMany: async ({ where }: { where: { tenantId: string; id: { in: string[] } } }) =>
        assets.filter((a) => a.tenantId === where.tenantId && where.id.in.includes(a.id as string)),
      updateMany: async ({ where, data }: { where: Rec & { status?: { in: string[] } }; data: Rec }) => {
        let count = 0;
        for (const a of assets) {
          if (a.id === where.id && a.tenantId === where.tenantId && (!where.status || where.status.in.includes(a.status as string))) {
            Object.assign(a, data);
            count++;
          }
        }
        return { count };
      },
    },
    mediaJob: {
      findFirst: async () => (opts.lastPayload === undefined ? null : { payload: opts.lastPayload }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  const storage = {
    getStableSignedUrl: async () => {
      if (opts.signFails) throw new Error('assinatura falhou');
      signed++;
      return `https://assinada/${signed}`;
    },
    headPrivateObject: async () => (opts.head === undefined ? HEAD : opts.head),
  };
  const jobsSvc = {
    enqueue: async (input: Rec) => {
      jobs.push(input);
      return { id: `job${jobs.length}` };
    },
  };
  const audit = {
    record: async (input: Rec) => {
      audits.push(input);
    },
  };
  const svc = new MediaAssetsService(prisma as never, storage as never, jobsSvc as never, audit as never);
  return { svc, assets, jobs, audits };
}

test('toDto: formato da seção 8, sem chave de storage e com sizeBytes numérico', async () => {
  const dto = await build().svc.toDto(row({ sizeBytes: 8421337n, thumbKey: 'tenants/t/media/thumb/a.webp', webKey: null }), viewer({ MEDIA: 'VIEW' }));
  assert.strictEqual(dto.sizeBytes, 8421337);
  assert.deepEqual(dto.urls, { thumb: 'https://assinada/1', web: null });
  assert.deepEqual([dto.collection, dto.tags, dto.uploadedBy], [{ id: 'c1', name: 'Retiro de jovens' }, [{ id: 't1', name: 'louvor' }], { id: 'u1', name: 'Ana' }]);
  for (const leak of ['storageKey', 'thumbKey', 'webKey', 'watermarkKey', 'multipartUploadId', 'tenantId', 'tenants/t/']) assert.ok(!JSON.stringify(dto).includes(leak), leak);
});
test('outra igreja responde 404; foto de álbum fora do acervo, só para fotos e coordenação', async () => {
  const { svc } = build({ assets: [row({ id: 'a1', inLibrary: false, source: 'ALBUM' })] });
  await assert.rejects(svc.getForViewer(viewer({ MEDIA: 'EDIT' }, OTHER_TENANT), 'a1'), NotFoundException);
  await assert.rejects(svc.getForViewer(viewer({ MEDIA: 'EDIT' }), 'a1'), NotFoundException);
  assert.equal((await svc.getForViewer(viewer({ MEDIA_PHOTOS: 'VIEW' }), 'a1')).id, 'a1');
  assert.deepEqual(await svc.status(viewer({ MEDIA: 'VIEW' }), ['a1']), []);
});
test('reprocess: recria o job, volta para PROCESSING e grava auditoria', async () => {
  const { svc, assets, jobs, audits } = build({ assets: [row({ id: 'a1', status: 'FAILED', processingError: 'x' })], lastPayload: { watermark: true }, head: HEAD });
  await svc.reprocess(viewer({ MEDIA_ADMIN: 'EDIT' }), 'a1');
  assert.deepEqual(pick(assets[0], 'status', 'processingError'), { status: 'PROCESSING', processingError: null });
  assert.deepEqual(jobs.map((j) => [j.type, j.payload]), [['PROCESS_ASSET', { watermark: true }]]);
  assert.deepEqual(pick(audits[0], 'module', 'entityType', 'entityId', 'action'), { module: 'media', entityType: 'MediaAsset', entityId: 'a1', action: 'REPROCESS' });
});
test('creditContact só aparece para MEDIA_ADMIN', async () => {
  const { svc } = build();
  assert.equal((await svc.toDto(row(), viewer({ MEDIA_ADMIN: 'VIEW' }))).creditContact, 'contato@exemplo.com');
  assert.equal((await svc.toDto(row(), { ...viewer({}), role: AdminUserRole.TENANT_ADMIN })).creditContact, 'contato@exemplo.com');
  assert.equal((await svc.toDto(row(), viewer({ MEDIA: 'EDIT' }))).creditContact, null);
  assert.equal((await svc.toDto(row(), null)).creditContact, null);
});
test('reprocess: em moderação ou com o objeto apagado, 409 e nenhum job', async () => {
  const review = build({ assets: [row({ id: 'a1', status: 'IN_REVIEW' })] });
  await assert.rejects(review.svc.reprocess(viewer({ MEDIA_ADMIN: 'EDIT' }), 'a1'), ConflictException);
  assert.equal(review.jobs.length, 0);
  const gone = build({ assets: [row({ id: 'a1', status: 'FAILED' })], head: null });
  await assert.rejects(gone.svc.reprocess(viewer({ MEDIA_ADMIN: 'EDIT' }), 'a1'), { message: MEDIA_MISSING_OBJECT_MESSAGE });
  assert.equal(gone.jobs.length, 0);
  assert.equal(gone.assets[0].status, 'FAILED');
});
test('reprocess: sem job anterior e sem marca d\'água usa payload vazio; arquivo de outra igreja responde 404', async () => {
  const { svc, jobs } = build({ assets: [row({ id: 'a1', status: 'ACTIVE', watermarkKey: null })] });
  await assert.rejects(svc.reprocess(viewer({ MEDIA_ADMIN: 'EDIT' }, OTHER_TENANT), 'a1'), NotFoundException);
  assert.equal(jobs.length, 0);
  const dto = await svc.reprocess(viewer({ MEDIA_ADMIN: 'EDIT' }), 'a1');
  assert.equal(dto.status, 'PROCESSING');
  assert.deepEqual(jobs.map((j) => pick(j, 'tenantId', 'assetId', 'payload')), [{ tenantId: TENANT, assetId: 'a1', payload: {} }]);
});
test('status: na ordem pedida, omite outra igreja e assinatura que falha vira null', async () => {
  const assets = [
    row({ id: 'a1', status: 'PROCESSING', thumbKey: null }),
    row({ id: 'a2', status: 'FAILED', processingError: 'Arquivo corrompido.', thumbKey: 'tenants/t/media/thumb/b.webp' }),
    row({ id: 'a3', tenantId: OTHER_TENANT }),
  ];
  const { svc } = build({ assets });
  assert.deepEqual(await svc.status(viewer({ MEDIA: 'VIEW' }), ['a2', 'a3', 'a1']), [
    { id: 'a2', status: 'FAILED', thumbUrl: 'https://assinada/1', processingError: 'Arquivo corrompido.' },
    { id: 'a1', status: 'PROCESSING', thumbUrl: null, processingError: null },
  ]);
  const failing = build({ assets: [row({ id: 'a1', thumbKey: 'tenants/t/media/thumb/a.webp', webKey: 'tenants/t/media/web/a.jpg' })], signFails: true });
  assert.equal((await failing.svc.status(viewer({ MEDIA: 'VIEW' }), ['a1']))[0].thumbUrl, null);
  assert.deepEqual((await failing.svc.getForViewer(viewer({ MEDIA: 'VIEW' }), 'a1')).urls, { thumb: null, web: null });
});
test('toDto: sem coleção nem autor, null; etiquetas em ordem de nome; datas em ISO', async () => {
  const dto = await build().svc.toDto(
    row({ collection: null, collectionId: null, uploadedById: null, uploadedByName: null, tags: [{ tag: { id: 't2', name: 'vigília' } }, { tag: { id: 't1', name: 'louvor' } }] }),
    viewer({ MEDIA: 'VIEW' }),
  );
  assert.deepEqual([dto.collection, dto.uploadedBy], [null, null]);
  assert.deepEqual(dto.tags.map((t) => t.name), ['louvor', 'vigília']);
  assert.equal(dto.capturedAt, '2026-11-14T22:42:00.000Z');
  assert.equal(dto.createdAt, '2026-12-20T12:00:00.000Z');
  assert.equal(dto.archivedAt, null);
  const many = await build().svc.toDtoMany([row({ id: 'a1' }), row({ id: 'a2' })], null);
  assert.deepEqual(many.map((d) => d.id), ['a1', 'a2']);
});
test('reprocess: sem job anterior (apagado pela limpeza), arquivo com marca d\'água mantém a marca', async () => {
  const { svc, jobs } = build({ assets: [row({ id: 'a1', status: 'ACTIVE', watermarkKey: 'tenants/t/media/watermark/a.jpg' })] });
  await svc.reprocess(viewer({ MEDIA_ADMIN: 'EDIT' }), 'a1');
  assert.deepEqual(jobs.map((j) => j.payload), [{ watermark: true }]);
});
