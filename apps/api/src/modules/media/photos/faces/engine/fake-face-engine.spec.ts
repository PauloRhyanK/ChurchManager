import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeFaceEngine, fakeImage } from './fake-face-engine';
import { ThrottledFaceEngine } from './throttled-face-engine';

test('motor falso: o roteiro manda nos rostos e nas semelhanças; imagem comum dá sempre o mesmo rosto', async () => {
  const e = new FakeFaceEngine();
  await e.createCollection('c');
  const photo = fakeImage([{ person: 'ana', ageLow: 30, ageHigh: 40 }, { person: 'x', similarTo: { ana: 91 } }, { person: 'y' }]);
  const faces = await e.indexImage('c', photo, 'foto-1', 20);
  assert.deepEqual([faces.length, faces.every((f) => typeof f.faceId === 'string')], [3, true]);
  assert.deepEqual((await e.searchByImage('c', fakeImage([{ person: 'ana' }]), 85)).map((h) => h.similarity), [99, 91]);
  assert.deepEqual(await e.inspect(Buffer.from('um jpeg qualquer')), await e.inspect(Buffer.from('um jpeg qualquer')));
  await e.deleteCollection('nao-existe');
  await assert.rejects(() => e.indexImage('nao-existe', fakeImage([{ person: 'a' }]), 'f', 20));
  await assert.rejects(() => e.searchByImage('c', fakeImage([]), 85));
});

test('motor falso: guarda só os maiores rostos e apaga por id', async () => {
  const e = new FakeFaceEngine();
  await e.createCollection('c');
  const box = (size: number) => ({ left: 0, top: 0, width: size, height: size });
  const photo = fakeImage([{ person: 'fundo', box: box(0.05) }, { person: 'frente', box: box(0.5) }]);
  const [face, ...rest] = await e.indexImage('c', photo, 'f', 1);
  assert.deepEqual([face.box.width, rest.length, e.faceCount('c')], [0.5, 0, 1]);
  await e.deleteFaces('c', [face.faceId!]);
  assert.equal(e.faceCount('c'), 0);
});

test('limite: 9 chamadas seguidas esperam pelo menos 2 segundos no relógio falso', async () => {
  let clock = 0;
  let slept = 0;
  const t = new ThrottledFaceEngine(new FakeFaceEngine(), {
    perSecond: 4,
    now: () => clock,
    sleep: async (ms) => {
      slept += ms;
      clock += ms;
    },
  });
  for (let i = 0; i < 9; i++) await t.inspect(fakeImage([]));
  assert.ok(slept >= 2000);
});
