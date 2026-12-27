import assert from 'node:assert/strict';
import test from 'node:test';
import { ALBUM, build, job, many, OTHER_TENANT, photo, TENANT } from '../testing';

const NOW = new Date('2026-12-20T12:00:00Z');
const close = job({ payload: { albumId: ALBUM } });

test('encerrar apaga original, web, miniatura e prévia de quem não é destaque; o destaque fica', async () => {
  const { closer, storage, db, jobs } = build({
    album: { status: 'CLOSED' },
    photos: [photo('p1'), photo('p2', { highlight: true })],
    otherAlbumPhotos: [photo('x1')],
  });
  await closer.handle(close);
  assert.deepEqual([...storage.deleted].sort(), ['orig/p1', 'thumb/p1', 'web/p1', 'wm/p1']);
  assert.deepEqual([db.assetIds(), jobs.calls.length], [['a-p2', 'a-x1'], 0]);
});

test('o storage falha no meio: o registro da foto fica, o job lança, e a rodada seguinte termina', async () => {
  const { closer, storage, db } = build({ album: { status: 'CLOSED' }, photos: [photo('p1'), photo('p2')], failDeleteOf: 'web/p2' });
  await assert.rejects(() => closer.handle(close));
  assert.deepEqual(db.assetIds(), ['a-p2']);
  storage.failDeleteOf = null;
  await closer.handle(close);
  assert.deepEqual(db.assetIds(), []);
});

test('foto ainda processando espera; bloco cheio pede outra rodada; álbum que não está CLOSED fica intacto', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const a = build({ album: { status: 'CLOSED' }, photos: [photo('p1', { assetStatus: 'PROCESSING' })] });
  await a.closer.handle(close);
  assert.deepEqual([a.storage.deleted.length, a.db.assetIds()], [0, ['a-p1']]);
  assert.deepEqual(a.jobs.calls, [
    { tenantId: TENANT, type: 'CLOSE_ALBUM', payload: { albumId: ALBUM }, runAfter: new Date(NOW.getTime() + 60_000) },
  ]);
  const b = build({ album: { status: 'CLOSED' }, photos: many(51) });
  await b.closer.handle(close);
  assert.deepEqual([b.db.assetIds().length, b.jobs.calls.length], [1, 1]);
  for (const status of ['OPEN', 'CURATION', 'READY', 'PUBLISHED']) {
    const c = build({ album: { status }, photos: [photo('p1')] });
    await c.closer.handle(close);
    assert.deepEqual([c.storage.deleted.length, c.db.assetIds().length], [0, 1], status);
  }
});

test('job de outra igreja com o id deste álbum não apaga nada', async () => {
  const { closer, storage } = build({ album: { status: 'CLOSED' }, photos: [photo('p1')] });
  await closer.handle(job({ tenantId: OTHER_TENANT, payload: { albumId: ALBUM } }));
  assert.equal(storage.deleted.length, 0);
});

test('os passos rodam na ordem e um "again" adia os seguintes', async () => {
  const { closer, storage, jobs } = build({ album: { status: 'CLOSED' }, photos: [photo('p1')] });
  assert.deepEqual(closer.steps().map((s) => s.name), ['faces', 'delete-photos']);
  const last = closer.steps();
  closer.steps = () => [{ name: 'antes', run: async () => 'again' }, ...last];
  await closer.handle(close);
  assert.deepEqual([storage.deleted.length, jobs.calls.length], [0, 1]);
});

test('encerrar apaga primeiro os rostos e as ligações, inclusive as do destaque que fica no acervo', async () => {
  const { closer, engine, db } = build({
    album: { status: 'CLOSED' },
    photos: [photo('p1'), photo('p2', { highlight: true })],
    faceEngine: true,
    recognition: { status: 'DONE' },
    faces: [{ albumPhotoId: 'p2', engineFaceId: 'x' }],
    personMatches: [{ albumPhotoId: 'p2', memberId: 'm1', source: 'MANUAL', status: 'CONFIRMED' }],
  });
  await engine.createCollection(`cm-fake-${ALBUM}`);
  await closer.handle(close);
  assert.deepEqual([db.rows.mediaFace.length, db.rows.mediaPersonMatch.length, await engine.listCollections('cm-')], [0, 0, []]);
  assert.deepEqual([db.photos().map((p) => p.id), db.rows.mediaAlbumRecognition[0].purgeReason], [['p2'], 'CLOSED']);
});
