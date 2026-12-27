import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTOR, ALBUM, ALBUM_2, assertNoIoInTx, COL, engineMatch, enrolled, facesWorld, indexedAlbum, KEY_1, M1, M2, manualMatch, p, rec,
  TENANT_A, tomorrow, yearsAgo, yesterday,
} from './testing/faces-world';

const ALBUM_3 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';

test('revogar pela ficha apaga a foto de referência, o cadastro e as ligações do motor; as feitas à mão ficam', async () => {
  const w = await facesWorld({
    ...enrolled(M1),
    matches: [engineMatch(M1, 'p1', 'CONFIRMED'), engineMatch(M1, 'p2', 'PENDING'), engineMatch(M1, 'p3', 'REJECTED'), manualMatch(M1, 'p4'), engineMatch(M2, 'p1', 'CONFIRMED')],
  });
  await w.consents.revoke(TENANT_A, ACTOR, M1, 'c-1', null);
  assert.deepEqual([w.storage.objects.has(KEY_1), w.db.mediaFaceEnrollment.length], [false, 0]);
  assert.deepEqual(w.db.mediaPersonMatch.map((m) => [m.memberId, m.source]), [[M1, 'MANUAL'], [M2, 'ENGINE']]);
  assert.notEqual(w.db.memberConsent[0].revokedAt, null);
  assert.deepEqual(w.engine.calls, []);
  assertNoIoInTx(w);
});

test('a própria pessoa, pelo site, apaga do mesmo jeito', async () => {
  const w = await facesWorld({ ...enrolled(M1), matches: [engineMatch(M1, 'p1', 'CONFIRMED')] });
  await w.consents.revokeWithoutUser(TENANT_A, M1, 'c-1', { reason: 'pelo site', actorName: 'Membro, pelo site' });
  assert.deepEqual([w.storage.objects.has(KEY_1), w.db.mediaFaceEnrollment.length, w.db.mediaPersonMatch.length], [false, 0, 0]);
});

test('se o storage falhar, a revogação não acontece e nada some do banco', async () => {
  const w = await facesWorld({ ...enrolled(M1), matches: [engineMatch(M1, 'p1', 'CONFIRMED')] });
  w.storage.failDelete = true;
  await assert.rejects(() => w.consents.revoke(TENANT_A, ACTOR, M1, 'c-1', null));
  assert.deepEqual([w.db.memberConsent[0].revokedAt, w.db.mediaFaceEnrollment.length, w.db.mediaPersonMatch.length], [null, 1, 1]);
});

test('revogar pela tela da mídia dá o mesmo resultado, mesmo com o consentimento já revogado', async () => {
  const w = await facesWorld({ ...enrolled(M1), matches: [engineMatch(M1, 'p1', 'CONFIRMED'), manualMatch(M1, 'p4')] });
  await w.enrollments.revoke(TENANT_A, ACTOR, 'e-1', 'pedido da pessoa');
  assert.deepEqual(
    [w.storage.objects.has(KEY_1), w.db.mediaFaceEnrollment.length, w.db.mediaPersonMatch.length, w.db.memberConsent[0].revokedReason],
    [false, 0, 1, 'pedido da pessoa'],
  );
  const old = await facesWorld({ ...enrolled(M1), consents: [{ id: 'c-1', memberId: M1, purpose: 'PHOTO_SEARCH', revokedAt: yesterday() }] });
  await old.enrollments.revoke(TENANT_A, ACTOR, 'e-1', 'x');
  assert.deepEqual([old.storage.objects.has(KEY_1), old.db.mediaFaceEnrollment.length], [false, 0]);
});

test('índice vencido: somem a coleção, as caixas e as ligações a conferir; as confirmadas ficam', async () => {
  const w = await facesWorld({ ...indexedAlbum(), matches: [engineMatch(M1, 'p1', 'CONFIRMED', { faceId: 'f-p1' }), engineMatch(M1, 'p2', 'PENDING'), manualMatch(M2, 'p1')] });
  await w.purge.purgeAlbum(TENANT_A, ALBUM, 'EXPIRED');
  assert.deepEqual([await w.engine.listCollections('cm-fake-'), w.db.mediaFace.length, w.db.mediaPersonMatch.map((m) => m.status)], [[], 0, ['CONFIRMED', 'CONFIRMED']]);
  assert.deepEqual([w.rec().status, w.rec().collectionId, w.rec().purgeReason], ['PURGED', null, 'EXPIRED']);
  assert.doesNotMatch(JSON.stringify(w.audit.records), /engineFaceId|collectionId|photoKey|box|cm-fake/);
  assertNoIoInTx(w);
});

test('álbum encerrado: somem também todas as ligações, com ou sem reconhecimento', async () => {
  const w = await facesWorld({ ...indexedAlbum(), matches: [engineMatch(M1, 'p1', 'CONFIRMED'), manualMatch(M2, 'p1')] });
  await w.purge.purgeAlbum(TENANT_A, ALBUM, 'CLOSED');
  assert.deepEqual([w.db.mediaPersonMatch.length, w.db.mediaFace.length, w.rec().purgeReason], [0, 0, 'CLOSED']);
  await w.purge.purgeAlbum(TENANT_A, ALBUM, 'CLOSED'); // o job pode rodar de novo
  assert.equal(w.audit.records.filter((r) => r.action === 'PURGE').length, 1);
  const semMotor = await facesWorld({ engineOff: true, photos: [p('p1')], matches: [manualMatch(M2, 'p1')] });
  await semMotor.purge.purgeAlbum(TENANT_A, ALBUM, 'CLOSED');
  assert.equal(semMotor.db.mediaPersonMatch.length, 0);
});

test('motor fora do alcance: o encerramento apaga o banco e deixa a coleção marcada para a rotina', async () => {
  for (const cfg of [{ engineOff: true }, { engineName: 'rekognition' as const }]) {
    const w = await facesWorld({ ...indexedAlbum(), ...cfg, matches: [engineMatch(M1, 'p1', 'CONFIRMED')] });
    await assert.rejects(() => w.purge.purgeAlbum(TENANT_A, ALBUM, 'EXPIRED'));
    assert.equal(w.db.mediaFace.length, 2);
    await w.purge.purgeAlbum(TENANT_A, ALBUM, 'CLOSED');
    assert.deepEqual([w.db.mediaPersonMatch.length, w.db.mediaFace.length, w.rec().status, w.rec().collectionId], [0, 0, 'FAILED', COL]);
    assert.ok(w.rec().indexExpiresAt <= new Date());
    assert.equal(w.engine.calls.length, 0);
    assert.equal(await w.purge.enqueueExpired(), 0);
  }
});

test('rotinas: o prazo enfileira só índice vencido e vivo; a diária apaga só coleção órfã do próprio prefixo', async () => {
  const w = await facesWorld({
    albums: [{ id: ALBUM }, { id: ALBUM_2 }, { id: ALBUM_3 }],
    recognitions: [
      rec(ALBUM, { indexExpiresAt: yesterday() }),
      rec(ALBUM_2, { indexExpiresAt: tomorrow() }),
      rec(ALBUM_3, { indexExpiresAt: yesterday(), status: 'PURGED', collectionId: null }),
    ],
  });
  assert.equal(await w.purge.enqueueExpired(), 1);
  assert.deepEqual(w.jobs.queued.map((j) => [j.type, j.payload]), [['PURGE_ALBUM_FACES', { albumId: ALBUM, reason: 'EXPIRED' }]]);
  const orphan = `cm-fake-${ALBUM_3}`;
  const outros = [`cm-outro-${ALBUM_3}`, `cm-fake-qa-${ALBUM_3}`];
  for (const id of [orphan, ...outros]) await w.engine.createCollection(id);
  assert.deepEqual(await w.purge.deleteOrphanCollections(), [orphan]);
  assert.deepEqual((await w.engine.listCollections('cm-')).sort(), [`cm-fake-${ALBUM_2}`, COL, ...outros].sort());
});

test('a rotina apaga o cadastro que ficou sem consentimento, ou cuja ficha passou a dizer que é menor', async () => {
  const seed = enrolled(M1);
  const w = await facesWorld({
    ...seed,
    consents: [{ id: 'c-1', memberId: M1, purpose: 'PHOTO_SEARCH', revokedAt: yesterday() }],
    members: [...seed.members!, { id: M2, birthDate: yearsAgo(16) }],
    enrollments: [...seed.enrollments!, { id: 'e-2', memberId: M2 }],
    matches: [engineMatch(M1, 'p1', 'CONFIRMED'), engineMatch(M2, 'p1', 'PENDING')],
  });
  assert.equal(await w.purge.purgeIneligible(), 2);
  assert.deepEqual([w.db.mediaFaceEnrollment.length, w.db.mediaPersonMatch.length, [...w.storage.objects.keys()].filter((k) => k.includes('face-ref'))], [0, 0, []]);
  const ok = await facesWorld(enrolled(M1));
  assert.equal(await ok.purge.purgeIneligible(), 0);
});

test('tirar fotos da oferta: rostos e ligações delas somem, e os ids do motor vão para a fila', async () => {
  const w = await facesWorld({ ...indexedAlbum(), matches: [engineMatch(M1, 'p1', 'CONFIRMED'), manualMatch(M2, 'p2')] });
  const ids = await w.purge.detachPhotos(w.prisma as never, TENANT_A, ALBUM, ['p1']);
  assert.equal(ids.length, 1);
  assert.deepEqual([w.photo('p1').facesIndexedAt, w.db.mediaFace.map((f) => f.albumPhotoId), w.db.mediaPersonMatch.map((m) => m.albumPhotoId)], [null, ['p2'], ['p2']]);
  await w.purge.enqueueUnindex(TENANT_A, ALBUM, []);
  await w.purge.enqueueUnindex(TENANT_A, ALBUM, ids);
  assert.deepEqual(w.jobs.queued.map((j) => j.type), ['UNINDEX_PHOTOS']);
  await w.runJobs();
  assert.equal(w.engine.faceCount(COL), 1);
});
