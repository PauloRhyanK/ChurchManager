import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenAiTranscriberClient } from './openai-transcriber.client';
import { TranscriberClient, TranscriberUnavailable } from './transcriber.client';
import { DisabledTranscriber, createTranscriber, describeTranscriber } from './transcriber.provider';
import { WorshipSyncService, readWorshipSyncConfig } from './worship-sync.service';

const KEY = 'sk-proj-SEGREDO1234567890abcdef';

test('com OPENAI_API_KEY usa a OpenAI (mesmo com TRANSCRIBER_URL)', () => {
  const config = readWorshipSyncConfig({ OPENAI_API_KEY: ` ${KEY} `, TRANSCRIBER_URL: 'http://transcriber:8000' });
  assert.equal(config.provider, 'openai');
  assert.equal(config.openAiApiKey, KEY);
  assert.ok(createTranscriber(config) instanceof OpenAiTranscriberClient);
  assert.equal(new WorshipSyncService({} as never, config).enabled(), true);
});

test('só com TRANSCRIBER_URL usa o transcritor próprio', () => {
  const config = readWorshipSyncConfig({ OPENAI_API_KEY: '  ', TRANSCRIBER_URL: ' http://transcriber:8000 ', TRANSCRIBER_TOKEN: ' tk ' });
  assert.equal(config.provider, 'self-hosted');
  assert.equal(config.transcriberUrl, 'http://transcriber:8000');
  assert.equal(config.transcriberToken, 'tk');
  assert.ok(createTranscriber(config) instanceof TranscriberClient);
  assert.equal(new WorshipSyncService({} as never, config).enabled(), true);
});

test('sem nenhum dos dois a sincronização fica desligada', async () => {
  const config = readWorshipSyncConfig({});
  assert.equal(config.provider, null);
  assert.equal(new WorshipSyncService({} as never, config).enabled(), false);
  const t = createTranscriber(config);
  assert.ok(t instanceof DisabledTranscriber);
  await assert.rejects(t.transcribe(Buffer.from('mp3'), ''), TranscriberUnavailable);
});

test('a linha de boot diz o provedor e nunca a chave', () => {
  const openai = describeTranscriber(readWorshipSyncConfig({ OPENAI_API_KEY: KEY }));
  assert.match(openai, /OpenAI/);
  assert.match(openai, /whisper-1/);
  assert.ok(!openai.includes(KEY) && !openai.includes('SEGREDO'));
  assert.match(describeTranscriber(readWorshipSyncConfig({ TRANSCRIBER_URL: 'http://transcriber:8000' })), /transcritor próprio/);
  assert.match(describeTranscriber(readWorshipSyncConfig({})), /desligada/);
});
