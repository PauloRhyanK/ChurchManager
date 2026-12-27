import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  ACTOR, adult, ALBUM, album, engineMatch, facesWorld, indexedAlbum, M1, M2, M9, manualMatch, p, TENANT_A, TENANT_B, yearsAgo,
  type FacesSeed, type FacesWorld,
} from './testing/faces-world';

/** O rosto `f-p1` ligado a duas pessoas, as duas a conferir. */
const conflict = (extra: FacesSeed['matches'] = []): FacesSeed => ({
  ...indexedAlbum(),
  enrollments: [{ memberId: M1 }],
  matches: [
    engineMatch(M1, 'p1', 'PENDING', { id: 'a1', faceId: 'f-p1', similarity: 90 }),
    engineMatch(M2, 'p1', 'PENDING', { id: 'a2', faceId: 'f-p1', similarity: 90 }),
    ...extra!,
  ],
});
const by = (w: FacesWorld, id: string) => w.db.mediaPersonMatch.find((m) => m.id === id)!;
const PAGE = { page: 1, limit: 50, status: 'PENDING' } as const;

test('confirmar uma ligação em conflito recusa a outra, e o lote vira uma linha de auditoria', async () => {
  const w = await facesWorld(conflict());
  assert.deepEqual(await w.matches.decide(TENANT_A, ACTOR, ALBUM, { ids: ['a1'], decision: 'CONFIRM' }), { updated: 1 });
  assert.deepEqual(
    [by(w, 'a1').status, by(w, 'a1').decidedById, by(w, 'a2').status, by(w, 'a2').rejectedBy],
    ['CONFIRMED', ACTOR.id, 'REJECTED', 'REVIEWER'],
  );
  assert.deepEqual(w.audit.records.map((r) => [r.entityType, r.action, r.meta]), [['MediaPersonMatch', 'DECIDE', { decision: 'CONFIRM', count: 1 }]]);
});

test('decide é tudo ou nada: já respondida, de outra igreja ou em conflito no mesmo lote', async () => {
  const w = await facesWorld(conflict([engineMatch(M1, 'p2', 'PENDING', { id: 'b1' })]));
  const decide = (tenant: string, ids: string[], decision: 'CONFIRM' | 'REJECT') => w.matches.decide(tenant, ACTOR, ALBUM, { ids, decision });
  await decide(TENANT_A, ['b1'], 'REJECT');
  await assert.rejects(() => decide(TENANT_A, ['a1', 'b1'], 'CONFIRM'), ConflictException);
  await assert.rejects(() => decide(TENANT_A, ['a1', 'a2'], 'CONFIRM'), ConflictException);
  await assert.rejects(() => decide(TENANT_B, ['a1'], 'CONFIRM'), NotFoundException);
  await assert.rejects(() => decide(TENANT_A, ['a1', 'nao-existe'], 'CONFIRM'), NotFoundException);
  assert.deepEqual([by(w, 'a1').status, by(w, 'a2').status, by(w, 'b1').rejectedBy], ['PENDING', 'PENDING', 'REVIEWER']);
});

test('duas pessoas conferindo ao mesmo tempo: a segunda recebe 409', async () => {
  const w = await facesWorld(conflict());
  const results = await Promise.allSettled([
    w.matches.decide(TENANT_A, ACTOR, ALBUM, { ids: ['a1'], decision: 'CONFIRM' }),
    w.matches.decide(TENANT_A, ACTOR, ALBUM, { ids: ['a2'], decision: 'CONFIRM' }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.ok((results[1] as PromiseRejectedResult).reason instanceof ConflictException);
  assert.deepEqual([by(w, 'a1').status, by(w, 'a2').status], ['CONFIRMED', 'REJECTED']);
});

test('a lista de conferência não vaza chave, id do motor nem o número da semelhança', async () => {
  const w = await facesWorld(conflict());
  const page = await w.matches.list(TENANT_A, ALBUM, PAGE);
  assert.doesNotMatch(
    JSON.stringify(page) + JSON.stringify(await w.matches.faces(TENANT_A, ALBUM, 'p1')) + JSON.stringify(await w.matches.people(TENANT_A, ALBUM)),
    /photoKey|engineFaceId|collectionId|"similarity"|tenants\//,
  );
  assert.deepEqual([page.items[0].similarityBand, page.items[0].conflictWith.map((c) => c.member.id)], ['MEDIUM', [M2]]);
  assert.deepEqual([page.items[0].photo.width, page.items[0].photo.height], [1600, 1200]);
  assert.deepEqual([!!page.items[0].member.referenceUrl, page.items[1].member.referenceUrl], [true, null]);
});

test('marcar à mão vale com o motor desligado e recusa menor, arquivada e foto fora da oferta', async () => {
  const w = await facesWorld({
    engineOff: true,
    ...album([p('p1'), p('p2', [], { excluded: true })]),
    members: [{ id: M1, birthDate: yearsAgo(10) }, { ...adult(M2), archivedAt: new Date() }, adult(M9)],
  });
  const tag = (photo: string, memberId: string) => w.matches.tag(TENANT_A, ACTOR, ALBUM, photo, { memberId });
  await assert.rejects(() => tag('p1', M1), /Menor de idade: marque o responsável\./);
  await assert.rejects(() => tag('p1', M2), UnprocessableEntityException);
  await assert.rejects(() => tag('p2', M9), ConflictException);
  await tag('p1', M9);
  assert.deepEqual(w.db.mediaPersonMatch.map((m) => [m.memberId, m.source, m.status, m.decidedById]), [[M9, 'MANUAL', 'CONFIRMED', ACTOR.id]]);
  await assert.rejects(() => tag('p1', M9), ConflictException);
  w.db.mediaAlbum[0].status = 'CLOSED';
  await assert.rejects(() => tag('p1', M9), ConflictException);
});

test('marcar quem já tinha ligação: a pendente é confirmada, a recusada vira manual', async () => {
  const w = await facesWorld({
    ...indexedAlbum(),
    matches: [engineMatch(M1, 'p1', 'PENDING', { id: 'a1' }), engineMatch(M2, 'p1', 'REJECTED', { id: 'a2', rejectedBy: 'REVIEWER' })],
  });
  await w.matches.tag(TENANT_A, ACTOR, ALBUM, 'p1', { memberId: M1 });
  await w.matches.tag(TENANT_A, ACTOR, ALBUM, 'p1', { memberId: M2 });
  assert.deepEqual([by(w, 'a1').source, by(w, 'a1').status], ['ENGINE', 'CONFIRMED']);
  assert.deepEqual([by(w, 'a2').source, by(w, 'a2').status, by(w, 'a2').rejectedBy], ['MANUAL', 'CONFIRMED', null]);
  await assert.rejects(() => w.matches.tag(TENANT_A, ACTOR, ALBUM, 'p2', { memberId: M1, faceId: 'f-p1' }), NotFoundException);
});

test('desfazer: a feita à mão some, a do motor fica recusada', async () => {
  const w = await facesWorld({
    ...indexedAlbum(),
    matches: [engineMatch(M1, 'p1', 'CONFIRMED', { id: 'a1' }), manualMatch(M2, 'p1', { id: 'a2' })],
  });
  for (const id of ['a1', 'a2']) await w.matches.untag(TENANT_A, ACTOR, ALBUM, 'p1', id);
  assert.deepEqual(w.db.mediaPersonMatch.map((m) => [m.id, m.status, m.rejectedBy]), [['a1', 'REJECTED', 'REVIEWER']]);
  assert.deepEqual(w.audit.records.map((r) => r.action), ['UNTAG', 'UNTAG']);
});

test('contagens por foto: rostos e pessoas confirmadas', async () => {
  const w = await facesWorld({ ...indexedAlbum(), matches: [engineMatch(M1, 'p1', 'CONFIRMED'), manualMatch(M2, 'p1'), engineMatch(M1, 'p2', 'PENDING')] });
  const counts = await w.matches.photoCounts(TENANT_A, ['p1', 'p2']);
  assert.deepEqual([counts.get('p1'), counts.get('p2')], [{ faces: 1, people: 2 }, { faces: 1, people: 0 }]);
});

test('outra igreja recebe 404 em pessoas, lista, rostos, marcação e desfazer', async () => {
  const w = await facesWorld(conflict());
  for (const call of [
    () => w.matches.people(TENANT_B, ALBUM),
    () => w.matches.list(TENANT_B, ALBUM, PAGE),
    () => w.matches.faces(TENANT_B, ALBUM, 'p1'),
    () => w.matches.tag(TENANT_B, ACTOR, ALBUM, 'p1', { memberId: M1 }),
    () => w.matches.untag(TENANT_B, ACTOR, ALBUM, 'p1', 'a1'),
  ]) {
    await assert.rejects(call, NotFoundException);
  }
});

test('rosto já confirmado para outra pessoa: confirmar ou marcar responde 409 e nada muda', async () => {
  const w = await facesWorld({
    ...indexedAlbum(),
    members: [adult(M9)],
    matches: [
      engineMatch(M1, 'p1', 'CONFIRMED', { id: 'a1', faceId: 'f-p1', decidedAt: new Date() }),
      engineMatch(M2, 'p1', 'PENDING', { id: 'a2', faceId: 'f-p1', similarity: 98 }),
    ],
  });
  await assert.rejects(() => w.matches.decide(TENANT_A, ACTOR, ALBUM, { ids: ['a2'], decision: 'CONFIRM' }), /já está confirmado para Pessoa 1/);
  await assert.rejects(() => w.matches.tag(TENANT_A, ACTOR, ALBUM, 'p1', { memberId: M9, faceId: 'f-p1' }), /já está confirmado para Pessoa 1/);
  assert.deepEqual([by(w, 'a1').status, by(w, 'a2').status, w.db.mediaPersonMatch.length], ['CONFIRMED', 'PENDING', 2]);
  await w.matches.decide(TENANT_A, ACTOR, ALBUM, { ids: ['a2'], decision: 'REJECT' });
});

test('marcar à mão num rosto recusa as sugestões pendentes de outras pessoas nele', async () => {
  const w = await facesWorld({ ...conflict(), members: [adult(M9)] });
  await w.matches.tag(TENANT_A, ACTOR, ALBUM, 'p1', { memberId: M9, faceId: 'f-p1' });
  assert.deepEqual([by(w, 'a1').status, by(w, 'a2').status, by(w, 'a2').rejectedBy], ['REJECTED', 'REJECTED', 'REVIEWER']);
});
