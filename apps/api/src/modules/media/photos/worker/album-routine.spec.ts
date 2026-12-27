import assert from 'node:assert/strict';
import test from 'node:test';
import { ALBUM, build, many, photo, TENANT } from '../testing';

const NOW = new Date('2026-12-20T12:00:00Z');

test('prazo vencido: um aviso por álbum, mesmo com o e-mail falhando, e nada é apagado', async () => {
  const { routine, mail, db, storage, jobs } = build({
    albums: [{ status: 'READY', closesAt: new Date('2026-12-19T00:00:00Z') }],
    photos: many(2),
    settings: { notifyEmails: ['a@exemplo.org'] },
    mailFails: true,
  });
  await routine.run(NOW);
  await routine.run(NOW);
  assert.equal(mail.attempts, 1);
  assert.deepEqual([db.album().status, db.album().closeNoticeAt, storage.deleted.length], ['READY', NOW, 0]);
  assert.equal(jobs.calls.length, 0);
});

test('encerramento parado (o job falhou três vezes): a rotina recoloca na fila, e só se não houver job vivo', async () => {
  const stuck = { albums: [{ status: 'CLOSED', closedAt: new Date('2026-12-20T10:00:00Z') }], photos: many(4) };
  const requeued = [{ tenantId: TENANT, type: 'CLOSE_ALBUM', payload: { albumId: ALBUM } }];
  const failed = { type: 'CLOSE_ALBUM', status: 'FAILED', payload: { albumId: ALBUM } };
  const idle = build({ ...stuck, jobsInQueue: [failed] });
  await idle.routine.run(NOW);
  assert.deepEqual(idle.jobs.calls, requeued);
  const busy = build({ ...stuck, jobsInQueue: [{ ...failed, status: 'QUEUED' }] });
  await busy.routine.run(NOW);
  assert.equal(busy.jobs.calls.length, 0);
  const done = build({ ...stuck, photos: many(2, { highlight: true }) });
  await done.routine.run(NOW);
  assert.equal(done.jobs.calls.length, 0);
});

test('arquivo do álbum que ficou sem foto (a API caiu ao concluir o envio) volta para o álbum', async () => {
  const old = new Date('2026-12-20T10:00:00Z');
  const { routine, db } = build({
    albums: [{ status: 'OPEN' }],
    photos: [photo('p1')],
    assets: [
      { id: 'solto', status: 'ACTIVE', createdAt: old },
      { id: 'enviando', status: 'UPLOADING', createdAt: old },
      { id: 'agora', status: 'PROCESSING', createdAt: NOW },
      { id: 'sem-album', status: 'ACTIVE', uploadBatchId: 'album-apagado', createdAt: old },
    ],
  });
  await routine.run(NOW);
  assert.deepEqual(db.photos().map((p) => p.assetId), ['a-p1', 'solto']);
});
