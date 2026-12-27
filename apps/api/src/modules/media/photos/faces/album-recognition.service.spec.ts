import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { fakeImage } from './engine/fake-face-engine';
import {
  ACTOR, adult, ALBUM, album, assertNoIoInTx, COL, engineMatch, enrolled, facesWorld, indexedAlbum, M1, M2, M9, manualMatch, p,
  TENANT_A, TENANT_B, yearsAgo, yesterday, type FacesWorld,
} from './testing/faces-world';

const start = (w: FacesWorld) => w.recognition.startForAlbum(TENANT_A, ALBUM, ACTOR);
const grown = { ageLow: 30, ageHigh: 40 };
const teen = { person: 'jovem', ageLow: 14, ageHigh: 20 };
const BIG = { left: 0.2, top: 0.2, width: 0.5, height: 0.5 };
const child = { person: 'crianca', ageLow: 6, ageHigh: 10, box: BIG };
const matchJob = (memberId: string, tenantId = TENANT_A) => ({ tenantId, payload: { albumId: ALBUM, memberId, counted: false } });
const matchesOf = (w: FacesWorld, m: string) =>
  w.db.mediaPersonMatch.filter((x) => x.memberId === m).map((x) => [x.albumPhotoId, x.status]).sort();

test('foto fora da oferta nunca é enviada ao motor, nem a que saiu depois de enfileirada', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a' }]), p('p2', [{ person: 'b' }], { excluded: true, excludeReason: 'SENSITIVE' })]));
  await start(w);
  w.photo('p1').excluded = true;
  await w.runJobs();
  assert.deepEqual([w.engine.indexed(), w.db.mediaFace.length, w.rec().status], [[], 0, 'DONE']);
});

test('foto que sai da oferta enquanto o motor lê: nada é gravado e os rostos saem do índice', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a' }])]));
  await start(w);
  w.engine.afterIndex = async () => void (w.photo('p1').excluded = true);
  await w.runJobs();
  assert.deepEqual([w.engine.indexed(), w.db.mediaFace.length, w.engine.faceCount(COL), w.rec().status], [['p1'], 0, 0, 'DONE']);
});

test('rosto com idade estimada abaixo de 18 sai do índice na hora e fica só a caixa', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a', ...grown }, teen])]));
  await start(w);
  await w.runJobs();
  assert.deepEqual(w.db.mediaFace.map((f) => [f.minor, f.engineFaceId === null]), [[false, false], [true, true]]);
  assert.deepEqual([w.engine.faceCount(COL), w.rec().facesIndexed, w.rec().minorsSkipped], [1, 1, 1]);
});

test('criança em primeiro plano: a foto sai da oferta sozinha e nenhum rosto dela fica', async () => {
  const w = await facesWorld(album([p('p1', [child, { person: 'a', ...grown }])]));
  await start(w);
  await w.runJobs();
  const ph = w.photo('p1');
  assert.deepEqual([ph.excluded, ph.excludeReason, ph.autoExcluded, ph.curatedByName, ph.facesIndexedAt], [true, 'MINOR', true, 'Automático', null]);
  assert.deepEqual([w.engine.faceCount(COL), w.db.mediaFace.length, w.rec().photosIndexed, w.rec().status], [0, 0, 1, 'DONE']);
});

test('foto devolvida à oferta por uma pessoa não sai de novo, e a criança continua fora do índice', async () => {
  const w = await facesWorld(album([p('p1', [child, { person: 'a', ...grown }], { minorOverride: true })]));
  await start(w);
  await w.runJobs();
  assert.deepEqual([w.photo('p1').excluded, w.engine.faceCount(COL), w.db.mediaFace.length], [false, 1, 2]);
});

test('busca: três faixas e conflito, só com os cadastros da própria igreja', async () => {
  const w = await facesWorld({
    ...album([
      p('p1', [{ person: 'r1', similarTo: { [M1]: 98 } }]),
      p('p2', [{ person: 'r2', similarTo: { [M1]: 90 } }]),
      p('p3', [{ person: 'r3', similarTo: { [M1]: 70 } }]),
      p('p4', [{ person: 'r4', similarTo: { [M1]: 98, [M2]: 97.5 } }]),
    ]),
    enrollments: [{ memberId: M1 }, { memberId: M2 }, { memberId: M9, tenantId: TENANT_B }],
  });
  await start(w);
  await w.runJobs();
  assert.deepEqual(
    [matchesOf(w, M1), matchesOf(w, M2), matchesOf(w, M9)],
    [[['p1', 'CONFIRMED'], ['p2', 'PENDING'], ['p4', 'PENDING']], [['p4', 'PENDING']], []],
  );
  assert.equal(w.db.mediaPersonMatch.find((x) => x.status === 'CONFIRMED')!.decidedAt, null);
  assert.deepEqual([w.rec().status, w.rec().membersTotal, w.rec().engineCalls], ['DONE', 2, 6]);
  assertNoIoInTx(w);
});

test('uma igreja nunca busca no índice de outra', async () => {
  const w = await facesWorld({ ...indexedAlbum(), enrollments: [{ memberId: M9, tenantId: TENANT_B }] });
  await w.handlers.match(matchJob(M9));
  await w.handlers.match(matchJob(M9, TENANT_B));
  assert.deepEqual([w.engine.calls.filter((c) => c.method === 'searchByImage').length, w.db.mediaPersonMatch.length], [0, 0]);
  await assert.rejects(() => w.recognition.status(TENANT_B, ALBUM), NotFoundException);
  await assert.rejects(() => w.recognition.retry(TENANT_B, ACTOR, ALBUM), NotFoundException);
  await assert.rejects(() => w.recognition.purgeNow(TENANT_B, ACTOR, ALBUM), NotFoundException);
});

test('quem não tem mais consentimento, ou é menor pela ficha, não é buscado nem conta na rodada', async () => {
  for (const break_ of [
    (w: FacesWorld) => void (w.db.memberConsent[0].revokedAt = yesterday()),
    (w: FacesWorld) => void (w.db.member[0].birthDate = yearsAgo(17)),
    (w: FacesWorld) => void (w.db.member[0].birthDate = null),
    (w: FacesWorld) => void (w.db.member[0].archivedAt = yesterday()),
    (w: FacesWorld) => void (w.db.member[0].status = 'DECEASED'),
  ]) {
    const w = await facesWorld({ ...enrolled(M1), ...album([p('p1', [{ person: 'r', similarTo: { [M1]: 99 } }])]) });
    break_(w);
    await w.handlers.match(matchJob(M1));
    await start(w);
    await w.runJobs();
    assert.deepEqual([w.db.mediaPersonMatch.length, w.rec().membersTotal, w.rec().status], [0, 0, 'DONE']);
    assert.equal(w.engine.calls.some((c) => c.method === 'searchByImage'), false);
  }
});

test('revogar durante a busca: nenhuma ligação fica', async () => {
  const seed = indexedAlbum([p('p1', [{ person: 'r', similarTo: { [M1]: 99 } }])]);
  const w = await facesWorld({ ...enrolled(M1), ...seed });
  const search = w.engine.searchByImage.bind(w.engine);
  w.engine.searchByImage = async (...args) => {
    const hits = await search(...args);
    await w.consents.revoke(TENANT_A, ACTOR, M1, 'c-1', null);
    return hits;
  };
  await w.handlers.match(matchJob(M1));
  assert.deepEqual([w.db.mediaPersonMatch.length, w.db.mediaFaceEnrollment.length], [0, 0]);
});

test('nenhum cadastro ativo, ou álbum sem foto na oferta: termina em DONE', async () => {
  const semCadastro = await facesWorld(album([p('p1', [{ person: 'a' }])]));
  await start(semCadastro);
  await semCadastro.runJobs();
  assert.deepEqual([semCadastro.rec().status, semCadastro.mailer.sent.length], ['DONE', 1]);
  const semFoto = await facesWorld({ ...album([p('p1', [{ person: 'a' }], { excluded: true })]), enrollments: [{ memberId: M1 }] });
  await start(semFoto);
  await semFoto.runJobs();
  assert.deepEqual([semFoto.rec().status, semFoto.engine.indexed().length], ['DONE', 0]);
});

test('duas buscas ao mesmo tempo no mesmo rosto: nenhuma passa direto', async () => {
  const w = await facesWorld({
    ...indexedAlbum([p('p1', [{ person: 'r', similarTo: { [M1]: 99, [M2]: 99 } }])]),
    enrollments: [{ memberId: M1 }, { memberId: M2 }],
  });
  await Promise.all([w.handlers.match(matchJob(M1)), w.handlers.match(matchJob(M2))]);
  assert.deepEqual(w.db.mediaPersonMatch.map((m) => m.status), ['PENDING', 'PENDING']);
});

test('ligação que já existe não é reescrita, e repetir a busca não muda nada', async () => {
  const w = await facesWorld({
    ...indexedAlbum([p('p1', [{ person: 'r', similarTo: { [M1]: 99 } }]), p('p2', [{ person: 's', similarTo: { [M1]: 99 } }])]),
    enrollments: [{ memberId: M1 }],
    matches: [engineMatch(M1, 'p1', 'REJECTED', { faceId: 'f-p1', rejectedBy: 'REVIEWER' })],
  });
  await w.handlers.match(matchJob(M1));
  await w.handlers.match(matchJob(M1));
  assert.deepEqual(matchesOf(w, M1), [['p1', 'REJECTED'], ['p2', 'CONFIRMED']]);
});

test('falha depois de indexar: a nova tentativa não indexa de novo e o menor sai do índice', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a', ...grown }, teen])]));
  w.engine.failNext('deleteFaces');
  await start(w);
  await w.runJobs();
  assert.deepEqual([w.engine.indexed(), w.engine.faceCount(COL), w.rec().photosIndexed, w.rec().photosFailed], [['p1'], 1, 1, 0]);
});

test('foto que falhou três vezes conta como falha; tentar de novo termina o serviço', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a', ...grown }]), p('p2', [child])]));
  w.engine.failNext('indexImage', 3);
  w.engine.failNext('deleteFaces', 3);
  await start(w);
  await w.runJobs();
  assert.deepEqual([w.rec().status, w.rec().photosFailed, w.photo('p2').excluded], ['FAILED', 2, true]);
  await w.recognition.retry(TENANT_A, ACTOR, ALBUM);
  await w.runJobs();
  assert.deepEqual([w.rec().status, w.rec().photosFailed, w.engine.faceCount(COL), w.db.mediaFace.length], ['DONE', 0, 1, 1]);
});

test('busca que falha três vezes não prende a rodada', async () => {
  const w = await facesWorld({ ...album([p('p1', [{ person: 'a' }])]), enrollments: [{ memberId: M1 }] });
  w.engine.failNext('searchByImage', 3);
  await start(w);
  await w.runJobs();
  assert.deepEqual([w.rec().status, w.rec().membersSearched], ['DONE', 1]);
});

test('coleção que não pôde ser criada: FAILED com o motivo, e tentar de novo funciona', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a' }])]));
  w.engine.failNext('createCollection');
  await start(w);
  assert.deepEqual([w.rec().status, w.jobs.queued.length, !!w.rec().error], ['FAILED', 0, true]);
  await w.recognition.retry(TENANT_A, ACTOR, ALBUM);
  await w.runJobs();
  assert.deepEqual([w.rec().status, w.rec().error], ['DONE', null]);
});

test('índice apagado com job ainda na fila: o job não recria a coleção nem regrava rosto', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a', ...grown }])]));
  await start(w);
  await w.purge.purgeAlbum(TENANT_A, ALBUM, 'MANUAL', ACTOR);
  await w.runJobs();
  assert.deepEqual([w.rec().status, w.db.mediaFace.length, (await w.engine.listCollections('cm-fake-')).includes(COL)], ['PURGED', 0, false]);
  await start(w);
  assert.equal(w.rec().status, 'PURGED');
  await assert.rejects(() => w.recognition.retry(TENANT_A, ACTOR, ALBUM), ConflictException);
});

test('concluir de novo: só a foto nova vai ao motor, o prazo não muda e todos são buscados outra vez', async () => {
  const w = await facesWorld({ ...indexedAlbum([p('p1', [{ person: 'r1' }])]), enrollments: [{ memberId: M1 }] });
  const expires = w.rec().indexExpiresAt;
  Object.assign(w.photo('p1'), { facesIndexedAt: null });
  w.db.mediaFace.length = 0;
  await start(w);
  await w.runJobs();
  assert.deepEqual([w.engine.indexed(), w.rec().indexExpiresAt, w.rec().membersSearched, w.rec().status], [['p1'], expires, 1, 'DONE']);
  await start(w);
  await w.runJobs();
  assert.deepEqual([w.engine.indexed(), w.rec().status], [['p1'], 'DONE']);
});

test('enquanto roda não dá para reabrir a curadoria; motor desligado não começa nada', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a' }])]));
  await start(w);
  await assert.rejects(() => w.recognition.assertNotRunning(TENANT_A, ALBUM), ConflictException);
  await assert.rejects(() => w.recognition.retry(TENANT_A, ACTOR, ALBUM), ConflictException);
  await w.runJobs();
  await w.recognition.assertNotRunning(TENANT_A, ALBUM);
  const off = await facesWorld({ engineOff: true, ...album([p('p1')]) });
  await start(off);
  assert.deepEqual([off.db.mediaAlbumRecognition.length, await off.recognition.status(TENANT_A, ALBUM)], [0, null]);
});

test('rodada parada sem job na fila vira FAILED e solta o álbum; a que anda fica como está', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a' }])]));
  await start(w);
  w.db.mediaAlbumRecognition[0].updatedAt = yesterday();
  w.db.mediaJob.push({ id: 'j', tenantId: TENANT_A, type: 'INDEX_PHOTO_FACES', status: 'QUEUED', payload: { albumId: ALBUM } });
  assert.equal(await w.recognition.failStalled(), 0);
  w.db.mediaJob.length = 0;
  assert.equal(await w.recognition.failStalled(), 1);
  assert.equal(w.rec().status, 'FAILED');
});

test('cadastro novo e foto trocada buscam em cada álbum com índice vivo', async () => {
  const w = await facesWorld({ ...indexedAlbum([p('p1', [{ person: 'r', similarTo: { [M1]: 99 } }])]), members: [adult(M1)] });
  await w.enrollments.create(TENANT_A, ACTOR, { memberId: M1, method: 'IN_PERSON', file: fakeImage([{ person: M1 }]) });
  assert.deepEqual(w.jobs.queued.map((j) => [j.type, j.payload.memberId, j.payload.counted]), [['MATCH_MEMBER_ALBUM', M1, false]]);
  await w.runJobs();
  assert.deepEqual(matchesOf(w, M1), [['p1', 'CONFIRMED']]);
  await w.enrollments.replacePhoto(TENANT_A, ACTOR, w.db.mediaFaceEnrollment[0].id, fakeImage([{ person: M1 }]));
  assert.equal(w.jobs.queued.length, 1);
});

test('o andamento não leva nome de coleção, e conta pessoas e pendências', async () => {
  const w = await facesWorld({
    ...indexedAlbum(),
    matches: [engineMatch(M1, 'p1', 'CONFIRMED'), engineMatch(M1, 'p2', 'PENDING'), engineMatch(M2, 'p2', 'REJECTED'), manualMatch(M9, 'p1')],
  });
  const dto = await w.recognition.status(TENANT_A, ALBUM);
  assert.deepEqual([dto!.people, dto!.pending, dto!.status], [2, 1, 'DONE']);
  assert.doesNotMatch(JSON.stringify(dto), /cm-fake|collection/i);
  const sums = await w.recognition.summaries(TENANT_A, [ALBUM]);
  assert.deepEqual(sums.get(ALBUM), { status: 'DONE', people: 2, pending: 1 });
  assert.equal((await w.recognition.summaries(TENANT_B, [ALBUM])).size, 0);
});

test('menor que o motor não conseguiu apagar: a rotina tira do índice sem ninguém pedir', async () => {
  const w = await facesWorld(album([p('p1', [{ person: 'a' }, { person: 'filho', ageLow: 14, ageHigh: 16, box: { left: 0, top: 0, width: 0.1, height: 0.1 } }]), p('p2', [{ person: 'b' }])]));
  w.engine.failNext('deleteFaces', 3);
  await w.recognition.startForAlbum(TENANT_A, ALBUM, ACTOR);
  await w.runJobs();
  assert.deepEqual([w.rec().status, w.rec().photosFailed, w.engine.faceCount(COL)], ['DONE', 1, 3]);
  await w.purge.resumeRemovals();
  assert.equal(w.engine.faceCount(COL), 2);
  assert.equal(w.db.mediaFace.find((f) => f.minor)!.engineFaceId, null);
  assertNoIoInTx(w);
  await w.recognition.retry(TENANT_A, ACTOR, ALBUM);
  await w.runJobs();
  assert.deepEqual([w.rec().photosFailed, w.rec().photosIndexed], [0, 2]);
});

test('retirada que falhou três vezes volta para a fila; com o motor desligado, espera', async () => {
  const failed = () => ({ id: 'j', tenantId: TENANT_A, type: 'UNINDEX_PHOTOS', status: 'FAILED', attempts: 3, payload: {}, finishedAt: new Date() });
  const w = await facesWorld(indexedAlbum());
  w.db.mediaJob.push(failed());
  await w.purge.resumeRemovals();
  assert.deepEqual([w.db.mediaJob[0].status, w.db.mediaJob[0].attempts], ['QUEUED', 0]);
  const off = await facesWorld({ ...indexedAlbum(), engineOff: true });
  off.db.mediaJob.push(failed());
  await off.purge.resumeRemovals();
  assert.equal(off.db.mediaJob[0].status, 'FAILED');
});
