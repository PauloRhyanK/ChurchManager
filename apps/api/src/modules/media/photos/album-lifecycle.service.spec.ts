import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException } from '@nestjs/common';
import { ALBUM, build, many, photo, TENANT, USER, USER_ID } from './testing';

test('concluir curadoria com o e-mail fora do ar ou sem avisados: READY, com readyAt e closesAt = readyAt + prazo de guarda', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T12:00:00Z') });
  const album = { status: 'CURATION' };
  const down = build({ album, settings: { offerDays: 60, notifyEmails: ['a@exemplo.org', 'b@exemplo.org'] }, mailFails: true });
  const a = await down.lifecycle.finishCuration(USER, ALBUM);
  assert.deepEqual([a.status, a.readyAt, a.closesAt], ['READY', '2026-12-15T12:00:00.000Z', '2027-02-13T12:00:00.000Z']);
  assert.equal(down.mail.attempts, 2);
  const empty = build({ album, settings: { offerDays: 60, notifyEmails: [] } });
  assert.deepEqual([(await empty.lifecycle.finishCuration(USER, ALBUM)).status, empty.mail.attempts], ['READY', 0]);
});

test('concluir com foto enviando ou processando: 409 e nada muda', async () => {
  for (const seed of [{ photos: [photo('p1', { assetStatus: 'PROCESSING' })] }, { assets: [{ id: 'up', status: 'UPLOADING' }] }]) {
    const { lifecycle, db } = build({ album: { status: 'CURATION' }, ...seed });
    await assert.rejects(() => lifecycle.finishCuration(USER, ALBUM), ConflictException);
    assert.equal(db.album().status, 'CURATION');
  }
});

test('reabrir a curadoria limpa as datas; concluir de novo permite outro aviso de prazo', async () => {
  const notice = new Date('2026-12-19T00:00:00Z');
  const { lifecycle, db } = build({ album: { status: 'READY', readyAt: new Date(), closesAt: new Date(), closeNoticeAt: notice } });
  await lifecycle.reopenCuration(USER, ALBUM);
  assert.deepEqual([db.album().status, db.album().readyAt, db.album().closesAt, db.album().closeNoticeAt], ['CURATION', null, null, notice]);
  await lifecycle.finishCuration(USER, ALBUM);
  assert.equal(db.album().closeNoticeAt, null);
  assert.deepEqual([db.audit()[0].action, db.audit()[0].meta], ['STATUS', { from: 'READY', to: 'CURATION' }]);
});

test('encerrar: CLOSED na hora, números guardados, job na fila; o segundo pedido é 409', async () => {
  const { lifecycle, db, jobs, storage } = build({
    album: { status: 'READY' },
    photos: [...many(5), ...many(3, { highlight: true }), ...many(2, { excluded: true })],
  });
  const a = await lifecycle.close(TENANT, ALBUM, { id: USER_ID });
  assert.deepEqual([a.status, a.closeStats], ['CLOSED', { photos: 10, highlights: 3, excluded: 2, deleted: 7 }]);
  assert.deepEqual(jobs.calls, [{ tenantId: TENANT, type: 'CLOSE_ALBUM', payload: { albumId: ALBUM } }]);
  assert.deepEqual([db.audit().at(-1)!.action, db.audit().at(-1)!.after], ['CLOSE', a.closeStats]);
  assert.equal(storage.deleted.length, 0, 'quem apaga é o worker');
  await assert.rejects(() => lifecycle.close(TENANT, ALBUM, { id: USER_ID }), ConflictException);
  assert.equal(jobs.calls.length, 1);
});

test('concluir a curadoria começa o reconhecimento; enquanto ele roda, reabrir é 409', async () => {
  const { lifecycle, jobs, db } = build({ album: { status: 'CURATION' }, photos: [photo('p1'), photo('p2', { excluded: true })], faceEngine: true });
  const a = await lifecycle.finishCuration(USER, ALBUM);
  assert.deepEqual([a.status, a.displayState, a.recognition], ['READY', 'RECOGNIZING', { status: 'INDEXING', people: 0, pending: 0 }]);
  assert.deepEqual(jobs.calls.map((j) => [j.type, j.payload.albumPhotoId, j.assetId]), [['INDEX_PHOTO_FACES', 'p1', undefined]]);
  await assert.rejects(() => lifecycle.reopenCuration(USER, ALBUM), ConflictException);
  assert.equal(db.album().status, 'READY');
  db.rows.mediaAlbumRecognition[0].status = 'DONE';
  assert.equal((await lifecycle.reopenCuration(USER, ALBUM)).status, 'CURATION');
});

test('motor desligado: concluir a curadoria não começa nada', async () => {
  const { lifecycle, jobs } = build({ album: { status: 'CURATION' }, photos: [photo('p1')] });
  const a = await lifecycle.finishCuration(USER, ALBUM);
  assert.deepEqual([a.displayState, a.recognition, jobs.calls.length], ['READY', null, 0]);
});
