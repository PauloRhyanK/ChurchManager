import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ALBUM, build, OTHER_ALBUM, photo, USER } from './testing';

const ASSET = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const FILE = { fileName: 'IMG_4821.jpg', contentType: 'image/jpeg', sizeBytes: 8421337 };
const isDuplicate = (e: ConflictException) => (e.getResponse() as { code: string }).code === 'DUPLICATE';
const uploading = (over = {}) => ({ id: ASSET, status: 'UPLOADING', originalName: FILE.fileName, sizeBytes: BigInt(FILE.sizeBytes), ...over });

test("envio do álbum: foto de origem ALBUM, fora do acervo, com marca d'água e crédito de quem enviou", async () => {
  const { uploads, upload } = build({ album: { status: 'OPEN' }, userName: 'Lucas' });
  await uploads.begin(USER, ALBUM, FILE);
  const [ctx, file] = upload.calls.begin[0];
  assert.deepEqual(
    [ctx.source, ctx.inLibrary, ctx.watermark, ctx.creditName, ctx.uploadBatchId, file.kind],
    ['ALBUM', false, true, 'Lucas', ALBUM, 'PHOTO'],
  );
  assert.deepEqual(ctx.limits, { accept: ['jpg', 'png', 'webp'], maxBytes: { IMAGE: 64 * 1024 * 1024 } });
});

test('repetida: mesmo nome e mesmo tamanho → 409 DUPLICATE, sem abrir envio; outro tamanho passa', async () => {
  const same = photo('p1', { asset: { originalName: 'IMG_4821.jpg', sizeBytes: 8421337n } });
  const { uploads, upload } = build({ album: { status: 'OPEN' }, photos: [same] });
  await assert.rejects(() => uploads.begin(USER, ALBUM, FILE), isDuplicate);
  assert.equal(upload.calls.begin.length, 0);
  await uploads.begin(USER, ALBUM, { ...FILE, sizeBytes: 8421338 });
  assert.equal(upload.calls.begin.length, 1);
});

test('álbum que não está OPEN (inclusive encerrado no meio do envio): 409 ao abrir e ao concluir, e nenhuma foto nasce', async () => {
  for (const status of ['CURATION', 'READY', 'CLOSED'] as const) {
    const { uploads, db } = build({ album: { status }, assets: [uploading()] });
    await assert.rejects(() => uploads.begin(USER, ALBUM, FILE), ConflictException);
    await assert.rejects(() => uploads.complete(USER, ALBUM, ASSET), ConflictException);
    assert.equal(db.photos().length, 0);
  }
});

test('concluir cria a foto uma vez só e leva o culto do álbum para o arquivo', async () => {
  const { uploads, db } = build({ album: { status: 'OPEN', worshipServiceId: 'culto-1' }, assets: [uploading()] });
  assert.deepEqual(await uploads.complete(USER, ALBUM, ASSET), { assetId: ASSET, status: 'PROCESSING' });
  await uploads.complete(USER, ALBUM, ASSET);
  assert.equal(db.photos().length, 1);
  assert.equal(db.rows.mediaAsset[0].worshipServiceId, 'culto-1');
});

test('concluir uma repetida cancela o envio e responde 409 DUPLICATE', async () => {
  const same = photo('p1', { asset: { originalName: FILE.fileName, sizeBytes: BigInt(FILE.sizeBytes) } });
  const { uploads, upload, db } = build({ album: { status: 'OPEN' }, photos: [same], assets: [uploading()] });
  await assert.rejects(() => uploads.complete(USER, ALBUM, ASSET), isDuplicate);
  assert.deepEqual([upload.calls.cancel, db.assetIds()], [[ASSET], ['a-p1']]);
});

test('encerrado enquanto o storage conferia: 409, mas a foto fica ligada ao álbum para o encerramento apagar', async () => {
  const { uploads, upload, db } = build({ album: { status: 'OPEN' }, assets: [uploading()] });
  upload.duringComplete = async () => void (db.album().status = 'CLOSED');
  await assert.rejects(() => uploads.complete(USER, ALBUM, ASSET), ConflictException);
  assert.deepEqual(db.photos().map((p) => [p.albumId, p.assetId]), [[ALBUM, ASSET]]);
});

test('arquivo de outro álbum: 404 em partes, concluir e cancelar', async () => {
  const { uploads } = build({ album: { status: 'OPEN' }, assets: [uploading({ uploadBatchId: OTHER_ALBUM })] });
  await assert.rejects(() => uploads.parts(USER, ALBUM, ASSET, [1]), NotFoundException);
  await assert.rejects(() => uploads.complete(USER, ALBUM, ASSET), NotFoundException);
  await assert.rejects(() => uploads.cancel(USER, ALBUM, ASSET), NotFoundException);
});
