import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ALBUM, build, photo, TENANT, USER } from './testing';

test('destaque: entra no acervo, na coleção do álbum, só interno', async () => {
  const { photos, db, collections } = build({
    album: { status: 'CURATION', title: 'Culto de domingo · 14/12 · 19h', date: new Date('2026-12-14T00:00:00Z') },
    photos: [photo('p1')],
  });
  assert.deepEqual(await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'HIGHLIGHT' }), { updated: 1 });
  assert.deepEqual(collections.calls[0], [TENANT, { type: 'ALBUM', name: 'Fotos do culto' }]);
  const a = db.asset('p1');
  assert.deepEqual([a.inLibrary, a.usage, a.collectionId], [true, 'INTERNAL', db.album().collectionId]);
  assert.deepEqual(db.collectionPath(a.collectionId), ['Fotos do culto', '2026', '14/12 · Culto de domingo · 19h']);
  assert.deepEqual([db.collection(a.collectionId).type, db.collection(a.collectionId).refId], ['ALBUM', ALBUM]);
});

test('dois álbuns com o mesmo nome no mesmo dia: a segunda coleção ganha " (2)"', async () => {
  const { photos, db } = build({ album: { status: 'CURATION', title: 'Batismo' }, photos: [photo('p1')] });
  const node = (id: string, name: string, parentId: string | null, refId: string | null) =>
    ({ id, tenantId: TENANT, type: 'ALBUM', name, parentId, refId, coverAssetId: null });
  db.rows.mediaCollection.push(node('r', 'Fotos do culto', null, null), node('y', '2026', 'r', null), node('n', '14/12 · Batismo', 'y', 'outro'));
  await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'HIGHLIGHT' });
  assert.equal(db.collection(db.album().collectionId).name, '14/12 · Batismo (2)');
});

test('repetir o destaque não desfaz o que a equipe mudou no acervo', async () => {
  const { photos, db } = build({ album: { status: 'CURATION' }, photos: [photo('p1', { highlight: true, asset: { usage: 'PUBLISHABLE' } })] });
  assert.deepEqual(await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'HIGHLIGHT' }), { updated: 0 });
  assert.equal(db.asset('p1').usage, 'PUBLISHABLE');
});

test('tirar o destaque tira do acervo; em uso numa demanda → 409 e nada muda', async () => {
  const { photos, db } = build({
    album: { status: 'CURATION' },
    photos: [photo('p1', { highlight: true }), photo('p2', { highlight: true })],
    inUse: ['p2'],
  });
  db.rows.mediaCollection.push({ id: 'c', tenantId: TENANT, coverAssetId: 'a-p1' });
  await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'UNHIGHLIGHT' });
  assert.deepEqual([db.photo('p1').highlight, db.asset('p1').inLibrary, db.asset('p1').collectionId], [false, false, null]);
  assert.equal(db.collection('c').coverAssetId, null, 'capa de coleção mostraria a foto a quem não vê o álbum');
  await assert.rejects(() => photos.batch(USER, ALBUM, { ids: ['p2'], action: 'UNHIGHLIGHT' }), ConflictException);
  assert.equal(db.asset('p2').inLibrary, true);
});

test('seleção velha: id de outro álbum, de outra igreja ou já apagado → 404 e nada muda', async () => {
  const { photos, db, storage } = build({
    album: { status: 'CURATION' },
    photos: [photo('p1')],
    otherAlbumPhotos: [photo('x1')],
    otherTenantPhotos: [photo('y1')],
  });
  for (const ids of [['p1', 'x1'], ['p1', 'y1'], ['p1', 'apagada']]) {
    await assert.rejects(() => photos.batch(USER, ALBUM, { ids, action: 'EXCLUDE', reason: 'MINOR' }), NotFoundException);
    await assert.rejects(() => photos.batch(USER, ALBUM, { ids, action: 'DELETE' }), NotFoundException);
  }
  assert.deepEqual([db.photo('p1').excluded, db.photos().length, storage.deleted.length], [false, 3, 0]);
});

test('409 sem mudar nada: destacar foto que processa ou falhou, apagar destaque, curar álbum READY', async () => {
  const a = build({
    album: { status: 'CURATION' },
    photos: [photo('p1'), photo('p2', { assetStatus: 'PROCESSING' }), photo('p3', { assetStatus: 'FAILED' }), photo('p4', { highlight: true })],
  });
  await assert.rejects(() => a.photos.batch(USER, ALBUM, { ids: ['p1', 'p2'], action: 'HIGHLIGHT' }), ConflictException);
  await assert.rejects(() => a.photos.batch(USER, ALBUM, { ids: ['p3'], action: 'HIGHLIGHT' }), ConflictException);
  await assert.rejects(() => a.photos.batch(USER, ALBUM, { ids: ['p1', 'p4'], action: 'DELETE' }), ConflictException);
  assert.deepEqual([a.db.photo('p1').highlight, a.db.photos().length, a.storage.deleted.length], [false, 4, 0]);
  for (const status of ['READY', 'PUBLISHED', 'CLOSED']) {
    const b = build({ album: { status }, photos: [photo('p1')] });
    await assert.rejects(() => b.photos.batch(USER, ALBUM, { ids: ['p1'], action: 'EXCLUDE', reason: 'QUALITY' }), ConflictException);
    await assert.rejects(() => b.photos.batch(USER, ALBUM, { ids: ['p1'], action: 'DELETE' }), ConflictException);
    assert.equal(b.storage.deleted.length, 0);
  }
});

test('álbum encerrado entre a leitura e a gravação: o destaque não entra', async () => {
  const { photos, db, collections } = build({ album: { status: 'CURATION' }, photos: [photo('p1')] });
  const ensure = collections.ensureSystemCollection;
  collections.ensureSystemCollection = async (...args) => {
    db.album().status = 'CLOSED';
    return ensure(...args);
  };
  await assert.rejects(() => photos.batch(USER, ALBUM, { ids: ['p1'], action: 'HIGHLIGHT' }), ConflictException);
  assert.deepEqual([db.photo('p1').highlight, db.asset('p1').inLibrary], [false, false]);
});

test('fora da oferta pede motivo e não mexe no destaque; voltar limpa o motivo; um registro por lote', async () => {
  const { photos, db } = build({ album: { status: 'OPEN' }, photos: [photo('p1', { highlight: true }), photo('p2')] });
  await assert.rejects(() => photos.batch(USER, ALBUM, { ids: ['p1'], action: 'EXCLUDE' }), BadRequestException);
  await photos.batch(USER, ALBUM, { ids: ['p1', 'p2'], action: 'EXCLUDE', reason: 'MINOR' });
  assert.deepEqual([db.photo('p1').excludeReason, db.photo('p1').highlight, db.photo('p1').curatedByName], ['MINOR', true, 'Bia']);
  assert.deepEqual(db.audit().map((a) => [a.action, a.meta]), [['CURATE', { action: 'EXCLUDE', reason: 'MINOR', count: 2 }]]);
  await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'RESTORE' });
  assert.deepEqual([db.photo('p1').excluded, db.photo('p1').excludeReason], [false, null]);
});

test('apagar: os quatro objetos, depois o registro; a capa volta à automática', async () => {
  const { photos, db, storage } = build({ album: { status: 'OPEN', coverPhotoId: 'p1' }, photos: [photo('p1'), photo('p2')] });
  assert.deepEqual(await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'DELETE' }), { updated: 1 });
  assert.deepEqual([...storage.deleted].sort(), ['orig/p1', 'thumb/p1', 'web/p1', 'wm/p1']);
  assert.deepEqual([db.assetIds(), db.album().coverPhotoId], [['a-p2'], null]);
  assert.deepEqual(db.audit().map((a) => [a.action, a.meta]), [['DELETE_PHOTOS', { count: 1 }]]);
});

test('o storage falha no meio do lote: o erro sobe, a foto fica como falha e o registro diz quantas saíram', async () => {
  const { photos, db } = build({ album: { status: 'OPEN' }, photos: [photo('p1'), photo('p2')], failDeleteOf: 'web/p2' });
  await assert.rejects(() => photos.batch(USER, ALBUM, { ids: ['p1', 'p2'], action: 'DELETE' }));
  assert.deepEqual([db.assetIds(), db.asset('p2').status], [['a-p2'], 'FAILED']);
  assert.deepEqual(db.audit().map((a) => a.meta), [{ count: 1 }]);
});

test('virou destaque depois da conferência: a exclusão não toca nos objetos', async () => {
  const { photos, db, prisma, storage } = build({ album: { status: 'OPEN' }, photos: [photo('p1')] });
  const updateMany = prisma.mediaAsset.updateMany;
  prisma.mediaAsset.updateMany = async (args: never) => {
    db.photo('p1').highlight = true; // outro curador destacou neste instante
    return updateMany(args);
  };
  await photos.batch(USER, ALBUM, { ids: ['p1'], action: 'DELETE' });
  assert.deepEqual([storage.deleted, db.asset('p1').status], [[], 'ACTIVE']);
});

test('ordem e página: hora da foto, sem data no fim, depois nome do arquivo e id', async () => {
  const { photos, db } = build({ album: { status: 'CURATION' }, photos: [photo('p1')] });
  await photos.list(USER, ALBUM, { view: 'all', page: 2, limit: 100 });
  assert.deepEqual(db.lastFindMany.orderBy, [
    { asset: { capturedAt: { sort: 'asc', nulls: 'last' } } },
    { asset: { originalName: 'asc' } },
    { id: 'asc' },
  ]);
  assert.deepEqual([db.lastFindMany.skip, db.lastFindMany.take], [100, 100]);
});

test('tentar de novo: só foto que falhou; volta a processar com marca d\'água', async () => {
  const { photos, db, jobs } = build({ album: { status: 'OPEN' }, photos: [photo('p1', { assetStatus: 'FAILED' }), photo('p2')] });
  const dto = await photos.reprocess(USER, ALBUM, 'p1');
  assert.equal(dto.asset.status, 'PROCESSING');
  assert.deepEqual(jobs.calls, [{ tenantId: TENANT, type: 'PROCESS_ASSET', assetId: 'a-p1', payload: { watermark: true } }]);
  await assert.rejects(() => photos.reprocess(USER, ALBUM, 'p2'), ConflictException);
  assert.equal(db.asset('p2').status, 'ACTIVE');
});

test('refazer marca d\'água: um job por foto ativa, sem repetir o que já está na fila; encerrado é 409', async () => {
  const { photos, jobs, db } = build({
    album: { status: 'READY' },
    photos: [photo('p1'), photo('p2'), photo('p3', { assetStatus: 'FAILED' })],
    jobsInQueue: [{ type: 'REWATERMARK', assetId: 'a-p2' }],
  });
  assert.deepEqual(await photos.rewatermark(USER, ALBUM), { queued: 1 });
  assert.deepEqual(jobs.calls, [{ tenantId: TENANT, type: 'REWATERMARK', assetId: 'a-p1' }]);
  db.album().status = 'CLOSED';
  await assert.rejects(() => photos.rewatermark(USER, ALBUM), ConflictException);
});

test('tirar da oferta ou apagar: os rostos e as ligações da foto somem e os ids do motor vão para a fila', async () => {
  for (const dto of [{ action: 'EXCLUDE', reason: 'SENSITIVE' }, { action: 'DELETE' }] as const) {
    const { photos, db, jobs } = build({
      album: { status: 'CURATION' },
      photos: [photo('p1'), photo('p2')],
      faceEngine: true,
      recognition: { status: 'DONE' },
      faces: [{ albumPhotoId: 'p1', engineFaceId: 'x1' }, { albumPhotoId: 'p2', engineFaceId: 'x2' }],
      personMatches: [{ albumPhotoId: 'p1', memberId: 'm1', status: 'CONFIRMED' }],
    });
    await photos.batch(USER, ALBUM, { ids: ['p1'], ...dto });
    assert.deepEqual(jobs.calls, [{ tenantId: TENANT, type: 'UNINDEX_PHOTOS', payload: { albumId: ALBUM, engineFaceIds: ['x1'] } }], dto.action);
    assert.deepEqual([db.rows.mediaFace.map((f) => f.albumPhotoId), db.rows.mediaPersonMatch.length], [['p2'], 0]);
  }
});

test('devolver à oferta a foto que saiu sozinha: o sistema não a tira de novo', async () => {
  const { photos, db } = build({
    album: { status: 'CURATION' },
    photos: [photo('p1', { excluded: true }), photo('p2', { excluded: true })],
  });
  Object.assign(db.photo('p1'), { autoExcluded: true, excludeReason: 'MINOR' });
  await photos.batch(USER, ALBUM, { ids: ['p1', 'p2'], action: 'RESTORE' });
  assert.deepEqual(['p1', 'p2'].map((id) => [db.photo(id).excluded, db.photo(id).autoExcluded, db.photo(id).minorOverride]), [
    [false, false, true],
    [false, false, false],
  ]);
});

test('a foto diz quantos rostos e pessoas tem; os filtros acham as que saíram sozinhas e as com pessoas', async () => {
  const { photos, db } = build({
    album: { status: 'CURATION' },
    photos: [photo('p1'), photo('p2'), photo('p3', { excluded: true })],
    faces: [{ albumPhotoId: 'p1' }, { albumPhotoId: 'p1' }],
    personMatches: [
      { albumPhotoId: 'p1', memberId: 'm1', status: 'CONFIRMED' },
      { albumPhotoId: 'p2', memberId: 'm1', status: 'PENDING' },
    ],
  });
  db.photo('p3').autoExcluded = true;
  const list = async (view: 'all' | 'withPeople' | 'autoExcluded') => (await photos.list(USER, ALBUM, { view })).items;
  assert.deepEqual((await list('all')).map((p) => [p.faces, p.people, p.autoExcluded]), [[2, 1, false], [0, 0, false], [0, 0, true]]);
  assert.deepEqual([(await list('withPeople')).map((p) => p.id), (await list('autoExcluded')).map((p) => p.id)], [['p1'], ['p3']]);
});
