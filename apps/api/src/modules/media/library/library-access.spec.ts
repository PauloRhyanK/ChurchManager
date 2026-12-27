import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdminUserRole, AdminUserStatus } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import type { MediaAssetRow } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import { LibraryAssetsService } from './library-assets.service';

const ID = '33333333-3333-4333-8333-333333333333';

function member(permissions: AuthUser['permissions']): AuthUser {
  return {
    userId: 'u1',
    tenantId: 't1',
    tenantSlug: 'demo',
    email: 'a@b.c',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}
const viewer = member({ MEDIA: 'VIEW' });
const coord = member({ MEDIA: 'VIEW', MEDIA_ADMIN: 'EDIT' });

const VIDEO = {
  id: ID,
  tenantId: 't1',
  kind: 'VIDEO',
  status: 'ACTIVE',
  usage: 'INTERNAL',
  originalName: 'culto.final.mov',
  contentType: 'video/quicktime',
  storageKey: 'tenants/t1/media/original/a.mov',
  webKey: null,
};
const PHOTO = { ...VIDEO, kind: 'PHOTO', originalName: 'foto.png', contentType: 'image/png', webKey: 'tenants/t1/media/web/a.jpg' };

type Call = { key: string; fileName?: string; seconds?: number; contentType?: string };

function make(row: Record<string, unknown> | null) {
  let seen: unknown;
  const signed: Call[] = [];
  const prisma = {
    mediaAsset: {
      findFirst: async ({ where }: { where: unknown }) => {
        seen = where;
        return row;
      },
    },
  };
  const storage = {
    getDownloadUrl: async (key: string, fileName: string, contentType?: string) => {
      signed.push({ key, fileName, contentType });
      return 'https://r2/download';
    },
    getSignedUrl: async (key: string, seconds?: number, contentType?: string) => {
      signed.push({ key, seconds, contentType });
      return 'https://r2/play';
    },
  };
  const svc = new LibraryAssetsService(prisma as never, {} as never, {} as never, storage as never);
  return { svc, signed, where: () => seen };
}

test('restrito: quem só tem MEDIA VIEW não baixa a web nem o original, e não toca', async () => {
  const { svc, signed } = make({ ...VIDEO, usage: 'RESTRICTED' });
  for (const call of [() => svc.download(viewer, ID, 'web'), () => svc.download(viewer, ID, 'original'), () => svc.play(viewer, ID)])
    await assert.rejects(call, ForbiddenException);
  assert.equal(signed.length, 0);
  const r = await svc.download(coord, ID, 'original');
  assert.deepEqual([Object.keys(r).sort(), r.fileName], [['expiresAt', 'fileName', 'url'], VIDEO.originalName]);
  assert.ok(Math.abs(new Date(r.expiresAt).getTime() - Date.now() - 300_000) < 5_000);
});

test('fora do acervo ou de outra igreja: 404, sem assinar nada', async () => {
  const { svc, signed, where } = make(null);
  for (const call of [() => svc.download(viewer, ID, 'original'), () => svc.play(viewer, ID)])
    await assert.rejects(call, NotFoundException);
  assert.deepEqual([where(), signed.length], [{ id: ID, tenantId: viewer.tenantId, inLibrary: true }, 0]);
});

test('em processamento: 409; sem versão web: 404; tocar só vídeo e áudio: 400; nada é assinado', async () => {
  for (const status of ['UPLOADING', 'PROCESSING']) {
    const { svc, signed } = make({ ...VIDEO, status });
    await assert.rejects(() => svc.download(viewer, ID, 'original'), ConflictException);
    await assert.rejects(() => svc.play(viewer, ID), ConflictException);
    assert.equal(signed.length, 0);
  }
  const noWeb = make(VIDEO);
  await assert.rejects(() => noWeb.svc.download(viewer, ID, 'web'), NotFoundException);
  const photo = make(PHOTO);
  await assert.rejects(() => photo.svc.play(viewer, ID), BadRequestException);
  assert.equal(noWeb.signed.length + photo.signed.length, 0);
});

test('força o tipo do banco ao servir; web vira .jpg; tocar dura 1 hora', async () => {
  const { svc, signed } = make(PHOTO);
  const web = await svc.download(viewer, ID, 'web');
  assert.equal(web.fileName, 'foto.jpg');
  await svc.download(viewer, ID, 'original');
  assert.deepEqual(signed, [
    { key: PHOTO.webKey, fileName: 'foto.jpg', contentType: 'image/jpeg' },
    { key: PHOTO.storageKey, fileName: 'foto.png', contentType: 'image/png' },
  ]);
  const v = make(VIDEO);
  const p = await v.svc.play(viewer, ID);
  assert.deepEqual(v.signed, [{ key: VIDEO.storageKey, seconds: 3600, contentType: 'video/quicktime' }]);
  assert.ok(Math.abs(new Date(p.expiresAt).getTime() - Date.now() - 3_600_000) < 5_000);
  assert.equal((await make({ ...PHOTO, originalName: 'sem-extensao' }).svc.download(viewer, ID, 'web')).fileName, 'sem-extensao.jpg');
});

test('toDto: restrito sem coordenação vem com urls.web null e com a miniatura', async () => {
  const keys: string[] = [];
  const storage = { getStableSignedUrl: async (k: string) => (keys.push(k), `https://r2/${k}`) };
  const assets = new MediaAssetsService({} as never, storage as never, {} as never, {} as never);
  const at = new Date('2026-12-20T12:00:00Z');
  const ROW = {
    ...PHOTO,
    source: 'TEAM',
    title: 't',
    description: null,
    sizeBytes: 1n,
    thumbKey: 'tenants/t1/media/thumb/a.jpg',
    collection: null,
    tags: [],
    createdAt: at,
    updatedAt: at,
    capturedAt: null,
    archivedAt: null,
  } as unknown as MediaAssetRow;
  const seen = await assets.toDto({ ...ROW, usage: 'RESTRICTED' }, viewer);
  assert.ok(seen.urls.web === null && seen.urls.thumb !== null);
  assert.ok(!keys.includes(PHOTO.webKey));
  assert.notEqual((await assets.toDto({ ...ROW, usage: 'RESTRICTED' }, coord)).urls.web, null);
  assert.equal((await assets.toDto({ ...ROW, usage: 'RESTRICTED' }, null)).urls.web, null);
});
