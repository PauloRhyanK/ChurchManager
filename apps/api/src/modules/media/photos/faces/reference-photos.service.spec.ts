import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeImage } from './engine/fake-face-engine';
import { ACTOR, adult, assertNoIoInTx, enrolled, facesWorld, KEY_1, M1, TENANT_A, TENANT_B, type FacesWorld } from './testing/faces-world';

const HOUR = 3_600_000;
const send = (w: FacesWorld) =>
  w.enrollments.create(TENANT_A, ACTOR, { memberId: M1, method: 'IN_PERSON', file: fakeImage([{ person: M1 }]) });

/** O processo morre com a foto já no storage: quem enviou nunca volta, e nenhum `catch` roda. */
async function dieAfterUpload(w: FacesWorld, work: () => Promise<unknown>): Promise<void> {
  await new Promise<void>((uploaded) => {
    w.storage.afterPut = () => (uploaded(), new Promise(() => {}));
    void work();
  });
  w.storage.afterPut = async () => {};
}

test('queda no meio do cadastro: a foto de referência que ficou sem registro é apagada', async () => {
  const w = await facesWorld({ members: [adult(M1)] });
  const before = Date.now();
  await dieAfterUpload(w, () => send(w));
  assert.deepEqual([w.storage.objects.size, w.db.mediaFaceEnrollment.length], [1, 0]);

  const [job] = w.jobs.queued as unknown as { type: string; runAfter: Date }[];
  assert.equal(job.type, 'DROP_FACE_REF');
  assert.ok(job.runAfter.getTime() >= before + HOUR, 'só depois de o cadastro em curso ter terminado');
  await w.runJobs();
  assert.equal(w.storage.objects.size, 0);
  // A pessoa pode ser cadastrada de novo.
  await send(w);
  assert.equal(w.storage.objects.size, 1);
});

test('queda no meio da troca: a foto nova some e a que vale continua', async () => {
  const w = await facesWorld(enrolled(M1));
  await dieAfterUpload(w, () => w.enrollments.replacePhoto(TENANT_A, ACTOR, 'e-1', fakeImage([{ person: M1 }])));
  await w.runJobs();
  assert.equal(w.db.mediaFaceEnrollment[0].photoKey, KEY_1);
  assert.deepEqual([...w.storage.objects.keys()].filter((k) => k.includes('face-ref')), [KEY_1]);
});

test('cadastro e troca que terminam não deixam limpeza na fila, e a limpeza não apaga foto em uso', async () => {
  const w = await facesWorld({ members: [adult(M1)] });
  const { id } = await send(w);
  await w.enrollments.replacePhoto(TENANT_A, ACTOR, id, fakeImage([{ person: M1 }]));
  assert.deepEqual(w.jobs.queued, []);
  const key = w.db.mediaFaceEnrollment[0].photoKey as string;
  await w.references.dropIfUnused(TENANT_A, key);
  assert.deepEqual([...w.storage.objects.keys()], [key]);
  assertNoIoInTx(w);
});

test('a limpeza já rodou quando o cadastro ia ser gravado: o cadastro não nasce apontando para nada', async () => {
  const w = await facesWorld({ members: [adult(M1)] });
  w.storage.afterPut = () => w.runJobs();
  await assert.rejects(() => send(w), /Envie a foto de novo/);
  assert.deepEqual([w.db.mediaFaceEnrollment.length, w.storage.objects.size], [0, 0]);
});

test('storage fora do ar na hora de desfazer: a limpeza continua na fila', async () => {
  const w = await facesWorld({ members: [adult(M1)] });
  w.storage.afterPut = async () => void (w.storage.failDelete = true);
  // O consentimento some depois de lido: a transação recusa e a foto não consegue ser apagada na hora.
  w.prisma.memberConsent.findUnique = async () => null;
  await assert.rejects(() => send(w), /autorização da pessoa foi retirada/);
  assert.equal(w.storage.objects.size, 1);
  w.storage.failDelete = false;
  await w.runJobs();
  assert.equal(w.storage.objects.size, 0);
});

test('limpeza que desistiu volta para a fila pela rotina, mesmo com o motor desligado', async () => {
  const w = await facesWorld({ engineOff: true });
  w.db.mediaJob.push({ id: 'j', tenantId: TENANT_A, type: 'DROP_FACE_REF', status: 'FAILED', attempts: 3, finishedAt: new Date() });
  await w.routines.list().find((r) => r.name === 'faces-purge-expired')!.fn();
  assert.deepEqual([w.db.mediaJob[0].status, w.db.mediaJob[0].attempts], ['QUEUED', 0]);
});

test('chave de outra igreja, ou fora da pasta das referências, nunca é apagada', async () => {
  const w = await facesWorld(enrolled(M1));
  w.storage.objects.set(`tenants/${TENANT_A}/media/orig/x.jpg`, Buffer.from('x'));
  await w.references.dropIfUnused(TENANT_B, KEY_1);
  await w.references.dropIfUnused(TENANT_A, `tenants/${TENANT_A}/media/orig/x.jpg`);
  assert.equal(w.storage.objects.has(KEY_1), true);
  assert.equal(w.storage.objects.has(`tenants/${TENANT_A}/media/orig/x.jpg`), true);
});
