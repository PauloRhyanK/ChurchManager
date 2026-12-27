import assert from 'node:assert/strict';
import { type Church, type Ctx, dbTest, newChurch, newMember, services } from '../../../testing/gestao-db';

const DIM = 64;
/** Vetor unitário fictício: pessoas diferentes ficam ortogonais. */
const vec = (axis: number) => Array.from({ length: DIM }, (_, i) => (i === axis ? 1 : 0));
const ADULT = new Date('1990-05-10');
const minor = () => new Date(Date.UTC(new Date().getUTCFullYear() - 17, 0, 1));
const files = [1, 2, 3].map((n) => ({ buffer: Buffer.from([0xff, 0xd8, n]) }));
const enrollDto = (axis: number) => ({ modelName: 'modelo', modelVersion: '1', embeddings: JSON.stringify([vec(axis), vec(axis), vec(axis)]) });

async function enrolled(c: Ctx, ch: Church, axis: number) {
  const actor = { id: ch.userId };
  const m = await newMember(c, ch.tenantId, { birthDate: ADULT });
  const consent = await c.face.grantConsent(ch.tenantId, actor, m.id, { method: 'IN_PERSON' }, undefined);
  await c.face.enroll(ch.tenantId, actor, m.id, enrollDto(axis), files);
  return { id: m.id, consentId: consent.id };
}
const photosOf = (c: Ctx, tenantId: string) => [...c.storage.objects.keys()].filter((k) => k.startsWith(`${tenantId}/members/face/`)).length;

dbTest('sem consentimento não há cadastro; o vetor fica cifrado e só é achado o rosto certo', async () => {
  const c = services();
  const ch = await newChurch(c);
  const semTermo = await newMember(c, ch.tenantId, { birthDate: ADULT });
  await assert.rejects(c.face.enroll(ch.tenantId, { id: ch.userId }, semTermo.id, enrollDto(0), files), /consentimento/);
  const a = await enrolled(c, ch, 1);
  const b = await enrolled(c, ch, 2);
  const profile = await c.prisma.memberFaceProfile.findUniqueOrThrow({ where: { memberId: a.id } });
  assert.doesNotMatch(profile.embeddingEnc, /\[|,/);
  const hit = await c.face.identify(ch.tenantId, { embedding: vec(2) });
  assert.deepEqual([hit.matched, hit.candidates[0].memberId], [true, b.id]);
  assert.equal((await c.face.identify(ch.tenantId, { embedding: vec(9) })).matched, false);
  // Restrito a outra pessoa, o dono do rosto não aparece.
  const restricted = await c.face.identify(ch.tenantId, { embedding: vec(2), candidateIds: [a.id] });
  assert.equal(restricted.matched, false);
  assert.ok(!restricted.candidates.some((x) => x.memberId === b.id));
});

dbTest('revogar o consentimento apaga vetor e fotos e a pessoa deixa de ser reconhecida na hora', async () => {
  const c = services();
  const ch = await newChurch(c);
  const a = await enrolled(c, ch, 1);
  assert.equal((await c.face.identify(ch.tenantId, { embedding: vec(1) })).matched, true);
  assert.equal(photosOf(c, ch.tenantId), 3);
  await c.consents.revoke(ch.tenantId, { id: ch.userId }, a.id, a.consentId, 'Pedido da pessoa');
  assert.equal(photosOf(c, ch.tenantId), 0);
  assert.equal(await c.prisma.memberFaceProfile.count({ where: { tenantId: ch.tenantId } }), 0);
  assert.equal(await c.prisma.memberFaceSample.count({ where: { tenantId: ch.tenantId } }), 0);
  const after = await c.face.identify(ch.tenantId, { embedding: vec(1) });
  assert.deepEqual([after.matched, after.candidates.length], [false, 0]);
});

dbTest('se a foto não puder ser apagada, a revogação falha e nada finge ter sido apagado', async () => {
  const c = services();
  const ch = await newChurch(c);
  const a = await enrolled(c, ch, 1);
  c.storage.failDelete = true;
  try {
    await assert.rejects(c.consents.revoke(ch.tenantId, { id: ch.userId }, a.id, a.consentId, null), /storage/);
  } finally {
    c.storage.failDelete = false;
  }
  const consent = await c.prisma.memberConsent.findUniqueOrThrow({ where: { id: a.consentId } });
  assert.equal(consent.revokedAt, null);
  await c.consents.revoke(ch.tenantId, { id: ch.userId }, a.id, a.consentId, null);
  assert.equal(photosOf(c, ch.tenantId), 0);
});

dbTest('dados faciais só de maiores de 18: vale para o consentimento, inclusive pela rota geral, e o cadastro', async () => {
  const c = services();
  const ch = await newChurch(c);
  const actor = { id: ch.userId };
  for (const birthDate of [minor(), null]) {
    const m = await newMember(c, ch.tenantId, { birthDate });
    await assert.rejects(c.face.grantConsent(ch.tenantId, actor, m.id, { method: 'IN_PERSON' }, undefined), /18 anos/);
    await assert.rejects(c.consents.grant(ch.tenantId, actor, m.id, { purpose: 'BIOMETRICS', method: 'IN_PERSON' }), /18 anos/);
    await assert.rejects(c.face.enroll(ch.tenantId, actor, m.id, enrollDto(1), files), /18 anos/);
    // Outras finalidades continuam livres.
    await c.consents.grant(ch.tenantId, actor, m.id, { purpose: 'IMAGE', method: 'IN_PERSON' });
  }
});

dbTest('nascimento corrigido para menor de idade, ou apagado, tira a pessoa do reconhecimento', async () => {
  const c = services();
  const ch = await newChurch(c);
  const a = await enrolled(c, ch, 1);
  assert.equal((await c.face.identify(ch.tenantId, { embedding: vec(1) })).matched, true);
  for (const birthDate of [minor().toISOString().slice(0, 10), null]) {
    await c.members.updateCore(ch.tenantId, { id: ch.userId }, a.id, { birthDate });
    const r = await c.face.identify(ch.tenantId, { embedding: vec(1) });
    assert.deepEqual([r.matched, r.candidates.length], [false, 0]);
  }
});

dbTest('rosto não atravessa igrejas, e o uso registrado não guarda imagem nem vetor', async () => {
  const c = services();
  const ch = await newChurch(c);
  const a = await enrolled(c, ch, 1);
  const o = await newChurch(c);
  assert.equal((await c.face.identify(o.tenantId, { embedding: vec(1), candidateIds: [a.id] })).candidates.length, 0);
  const use = { memberId: a.id, context: 'CELL_ATTENDANCE' as const, score: 0.8, confirmed: false };
  await assert.rejects(c.face.recordUse(o.tenantId, { id: o.userId }, use), /não encontrada/);
  await assert.rejects(c.face.status(o.tenantId, a.id, true), /não encontrada/);
  await assert.rejects(c.face.remove(o.tenantId, { id: o.userId }, a.id), /não tem dados/);
  await c.face.recordUse(ch.tenantId, { id: ch.userId }, use);
  const ev = await c.prisma.memberTimelineEvent.findFirstOrThrow({ where: { memberId: a.id, kind: 'FACE_MATCHED' } });
  assert.deepEqual(Object.keys(ev.meta as object).sort(), ['confirmed', 'context', 'contextId', 'contextLabel', 'score']);
});
