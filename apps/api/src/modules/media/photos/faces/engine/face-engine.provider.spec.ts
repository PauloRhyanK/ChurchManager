import assert from 'node:assert/strict';
import test from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
import { buildFaceEngine, FaceEngineGate, readFaceEngineConfig } from './face-engine.provider';
import { FakeFaceEngine } from './fake-face-engine';

const ALBUM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEYS = { MEDIA_FACE_ENGINE: 'rekognition', MEDIA_FACE_AWS_ACCESS_KEY_ID: 'x', MEDIA_FACE_AWS_SECRET_ACCESS_KEY: 'x' };

test('variáveis: padrão desligado; motor real sem prefixo fica desligado e diz por quê; coleção leva o prefixo', () => {
  assert.equal(readFaceEngineConfig({}).engine, 'off');
  assert.equal(readFaceEngineConfig({ MEDIA_FACE_ENGINE: 'outro' }).engine, 'off');
  assert.equal(readFaceEngineConfig({ MEDIA_FACE_ENGINE: 'fake' }).prefix, 'cm-fake');
  const semPrefixo = readFaceEngineConfig(KEYS);
  assert.deepEqual([semPrefixo.engine, /MEDIA_FACE_COLLECTION_PREFIX/.test(semPrefixo.problem ?? '')], ['off', true]);
  const semChaves = readFaceEngineConfig({ MEDIA_FACE_ENGINE: 'rekognition', MEDIA_FACE_COLLECTION_PREFIX: 'cm-qa' });
  assert.deepEqual([semChaves.engine, /MEDIA_FACE_AWS_ACCESS_KEY_ID/.test(semChaves.problem ?? '')], ['off', true]);
  const ok = readFaceEngineConfig({ ...KEYS, MEDIA_FACE_COLLECTION_PREFIX: 'cm-qa' });
  assert.deepEqual([ok.engine, ok.region], ['rekognition', 'sa-east-1']);
  assert.equal(new FaceEngineGate(new FakeFaceEngine(), { ...ok, engine: 'fake' }).collectionId(ALBUM), `cm-qa-${ALBUM}`);
});

test('motor desligado: não há motor e quem precisa dele recebe 503', () => {
  const cfg = readFaceEngineConfig({});
  assert.equal(buildFaceEngine(cfg), null);
  const gate = new FaceEngineGate(null, cfg);
  assert.deepEqual([gate.enabled, gate.name], [false, 'off']);
  assert.throws(
    () => gate.require(),
    (e) => e instanceof ServiceUnavailableException && e.message === 'Reconhecimento desligado.',
  );
});
