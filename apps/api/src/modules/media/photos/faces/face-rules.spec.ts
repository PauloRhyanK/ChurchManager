import assert from 'node:assert/strict';
import test from 'node:test';
import type { EngineFace } from './engine/face-engine';
import { ageOn, checkReferenceFaces, classifyPhotoFaces, planMemberMatches, similarityBand } from './face-rules';

const hit = (faceId: string, albumPhotoId: string, similarity: number) => ({ faceId, albumPhotoId, similarity });
const none = { existingPhotoIds: new Set<string>(), claims: new Map() };
const face = (ageLow?: number, ageHigh?: number, size = 0.1): EngineFace => ({
  box: { left: 0, top: 0, width: size, height: size },
  confidence: 99,
  sharpness: 90,
  brightness: 90,
  ageLow,
  ageHigh,
});

test('faixas: a partir de 97 confirma, de 85 a 97 vai para conferência, abaixo de 85 some', () => {
  const plan = planMemberMatches({ ...none, hits: [hit('f1', 'p1', 97), hit('f2', 'p2', 96.99), hit('f3', 'p3', 85), hit('f4', 'p4', 84.99)] });
  assert.deepEqual(plan.create.map((c) => [c.albumPhotoId, c.status]), [['p1', 'CONFIRMED'], ['p2', 'PENDING'], ['p3', 'PENDING']]);
  assert.deepEqual([97, 96.9, 85, 84, null].map(similarityBand), ['HIGH', 'MEDIUM', 'MEDIUM', null, null]);
});

test('dois rostos na mesma foto: vale a maior semelhança; ligação que já existe não é reescrita', () => {
  assert.deepEqual(planMemberMatches({ ...none, hits: [hit('f1', 'p1', 88), hit('f2', 'p1', 98)] }).create, [
    { faceId: 'f2', albumPhotoId: 'p1', similarity: 98, status: 'CONFIRMED' },
  ]);
  assert.deepEqual(planMemberMatches({ ...none, hits: [hit('f1', 'p1', 99)], existingPhotoIds: new Set(['p1']) }).create, []);
});

test('mesmo rosto para duas pessoas nunca passa direto', () => {
  const plan = (auto: boolean) =>
    planMemberMatches({ ...none, hits: [hit('f1', 'p1', 99)], claims: new Map([['f1', [{ id: 'outra', auto }]]]) });
  assert.deepEqual([plan(true).create[0].status, plan(true).demote], ['PENDING', ['outra']]);
  assert.deepEqual([plan(false).create[0].status, plan(false).demote], ['PENDING', []]);
});

test('menores: meio da faixa abaixo de 18 fica fora do índice; sem faixa também', () => {
  const [adult, teen, edge, unknown] = [face(30, 40), face(14, 20), face(16, 20), face()];
  assert.deepEqual(classifyPhotoFaces([adult, teen, edge, unknown], { minorOverride: false }), {
    autoExclude: false,
    minors: [teen, unknown],
    indexed: [adult, edge],
  });
});

test('criança em primeiro plano: maior rosto abaixo de 12 tira a foto; devolvida por uma pessoa, não tira de novo', () => {
  const [child, adult] = [face(6, 10, 0.5), face(30, 40, 0.1)];
  assert.deepEqual(classifyPhotoFaces([adult, child], { minorOverride: false }), { autoExclude: true, minors: [child], indexed: [] });
  assert.deepEqual(classifyPhotoFaces([adult, child], { minorOverride: true }), { autoExclude: false, minors: [child], indexed: [adult] });
  assert.equal(classifyPhotoFaces([face(30, 40, 0.5), face(6, 10, 0.1)], { minorOverride: false }).autoExclude, false);
});

test('idade pela data: 18 só no dia do aniversário', () => {
  const on = new Date('2026-12-20T12:00:00Z');
  assert.equal(ageOn(new Date('2008-12-21T00:00:00Z'), on), 17);
  assert.equal(ageOn(new Date('2008-12-20T00:00:00Z'), on), 18);
});

test('foto de referência: um rosto só, nítido e claro', () => {
  assert.equal(checkReferenceFaces([]), 'NO_FACE');
  assert.equal(checkReferenceFaces([face(), face()]), 'MANY_FACES');
  assert.equal(checkReferenceFaces([{ ...face(), sharpness: 5 }]), 'POOR_QUALITY');
  assert.equal(checkReferenceFaces([{ ...face(), brightness: 5 }]), 'POOR_QUALITY');
  assert.equal(checkReferenceFaces([face()]), null);
});
