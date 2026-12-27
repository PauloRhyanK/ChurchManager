import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ALBUM, build, many, OTHER_TENANT, photo, TENANT, USER, viewer } from './testing';

const CULTO = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EVENTO = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const DAY = new Date('2026-12-14T00:00:00Z');
const culto = { id: CULTO, tenantId: TENANT, name: 'Culto de domingo', date: DAY, startTime: '19:00' };

test('álbum do culto: título montado; pedir de novo responde 409 com o álbum', async () => {
  const { albums } = build({ services: [culto] });
  const a = await albums.create(USER, { worshipServiceId: CULTO });
  assert.deepEqual([a.title, a.date, a.status, a.displayState], ['Culto de domingo · 14/12 · 19h', '2026-12-14', 'OPEN', 'WAITING_UPLOAD']);
  assert.deepEqual(a.source, { type: 'WORSHIP_SERVICE', id: CULTO });
  await assert.rejects(
    () => albums.create(USER, { worshipServiceId: CULTO }),
    (e: ConflictException) => {
      const body = e.getResponse() as { code: string; album: { id: string } };
      return body.code === 'ALBUM_EXISTS' && body.album.id === a.id;
    },
  );
});

test('evento aceita vários álbuns; origem de outra igreja é 404; forma incompleta ou dupla é 400', async () => {
  const { albums, db } = build({
    services: [{ ...culto, tenantId: OTHER_TENANT }],
    events: [{ id: EVENTO, title: 'Retiro', date: DAY }],
  });
  await albums.create(USER, { eventId: EVENTO });
  await albums.create(USER, { eventId: EVENTO });
  assert.equal(db.rows.mediaAlbum.length, 2);
  await assert.rejects(() => albums.create(USER, { worshipServiceId: CULTO }), NotFoundException);
  for (const dto of [{}, { title: 'Batismo' }, { eventId: EVENTO, title: 'Batismo', date: '2026-12-14' }]) {
    await assert.rejects(() => albums.create(USER, dto), BadRequestException);
  }
});

test('álbum de outra igreja é 404 para ler, alterar e apagar', async () => {
  const { albums } = build({ album: {} });
  const other = viewer({ MEDIA_ADMIN: 'EDIT' }, OTHER_TENANT);
  await assert.rejects(() => albums.get(other, ALBUM), NotFoundException);
  await assert.rejects(() => albums.update(other, ALBUM, { title: 'x' }), NotFoundException);
  await assert.rejects(() => albums.remove(other, ALBUM), NotFoundException);
});

test('apagar álbum: só vazio; com foto, com envio no ar ou encerrado é 409', async () => {
  for (const seed of [
    { album: {}, photos: [photo('p1')] },
    { album: {}, assets: [{ id: 'up', status: 'UPLOADING' }] },
    { album: {}, assets: [{ id: 'solto', status: 'ACTIVE' }] },
    { album: { status: 'CLOSED' } },
  ]) {
    const { albums, db } = build(seed);
    await assert.rejects(() => albums.remove(USER, ALBUM), ConflictException);
    assert.equal(db.rows.mediaAlbum.length, 1);
  }
  const vazio = build({ album: {} });
  await vazio.albums.remove(USER, ALBUM);
  assert.equal(vazio.db.rows.mediaAlbum.length, 0);
});

test('números do álbum; envio com a URL vencida (aba fechada) não conta como enviando', async () => {
  const { albums } = build({
    album: {},
    photos: [...many(3), ...many(2, { highlight: true }), ...many(1, { excluded: true }), photo('f', { assetStatus: 'FAILED' })],
    assets: [
      { id: 'up1', status: 'UPLOADING' },
      { id: 'up2', status: 'UPLOADING', createdAt: new Date(Date.now() - 2 * 3_600_000) },
    ],
  });
  const a = await albums.get(USER, ALBUM);
  assert.deepEqual(a.counts, { photos: 7, uploading: 1, processing: 0, failed: 1, highlights: 2, excluded: 1 });
  assert.equal(a.displayState, 'PROCESSING');
  assert.deepEqual(a.photographers?.map((p) => [p.name, p.photos]), [['Lucas', 7]]);
  assert.equal(JSON.stringify(a).includes('storageKey'), false);
});

test('capa só com foto do próprio álbum; encerrado não muda', async () => {
  const { albums, db } = build({ album: {}, photos: [photo('p1')], otherAlbumPhotos: [photo('x1')] });
  await albums.update(USER, ALBUM, { coverPhotoId: 'p1' });
  assert.equal(db.album().coverPhotoId, 'p1');
  await assert.rejects(() => albums.update(USER, ALBUM, { coverPhotoId: 'x1' }), NotFoundException);
  db.album().status = 'CLOSED';
  await assert.rejects(() => albums.update(USER, ALBUM, { title: 'Outro' }), ConflictException);
});
