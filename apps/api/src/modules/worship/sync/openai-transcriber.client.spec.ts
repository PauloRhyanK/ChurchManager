import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OPENAI_MAX_AUDIO_BYTES,
  OPENAI_MAX_PROMPT,
  OPENAI_TRANSCRIPTIONS_URL,
  OpenAiTranscriberClient,
} from './openai-transcriber.client';
import {
  AudioTooLargeForTranscription,
  TranscriberAuthError,
  TranscriberQuotaExceeded,
  TranscriberTimeout,
  TranscriberUnavailable,
} from './transcriber.client';

const KEY = 'sk-proj-SEGREDO1234567890abcdef';

function client(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return impl(url, init);
  };
  return { c: new OpenAiTranscriberClient(KEY, fetchFn as typeof fetch), calls };
}

const ok = () =>
  Response.json({
    task: 'transcribe',
    language: 'portuguese',
    duration: 187.4,
    text: 'luz da manhã',
    words: [
      { word: 'luz', start: 1, end: 1.5 },
      { word: 'da', start: 1.5, end: 1.7 },
      { word: 'manhã', start: 1.7, end: 2.4 },
    ],
  });

/** O erro e a mensagem não podem carregar a chave (nem parte dela). */
function semChave(e: unknown) {
  const text = `${(e as Error).message} ${String(e)} ${(e as Error).stack ?? ''}`;
  assert.ok(!text.includes(KEY), `a chave apareceu no erro: ${text}`);
  assert.ok(!text.includes('SEGREDO'), `parte da chave apareceu no erro: ${text}`);
}

test('envia os campos do multipart e a chave no Authorization', async () => {
  const { c, calls } = client(async () => ok());
  await c.transcribe(Buffer.from('mp3'), 'Luz da manhã');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, OPENAI_TRANSCRIPTIONS_URL);
  assert.equal(OPENAI_TRANSCRIPTIONS_URL, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${KEY}`);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  const form = calls[0].init.body as FormData;
  const file = form.get('file');
  assert.ok(file instanceof File);
  assert.equal(file.name, 'audio.mp3');
  assert.equal(Buffer.from(await file.arrayBuffer()).toString(), 'mp3');
  assert.equal(form.get('model'), 'whisper-1');
  assert.equal(form.get('language'), 'pt');
  assert.equal(form.get('response_format'), 'verbose_json');
  assert.deepEqual(form.getAll('timestamp_granularities[]'), ['word']);
  assert.equal(form.get('prompt'), 'Luz da manhã');
});

test('WAV vai como audio.wav com audio/wav', async () => {
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(32)]);
  const { c, calls } = client(async () => ok());
  await c.transcribe(wav, '');
  const file = (calls[0].init.body as FormData).get('file') as File;
  assert.equal(file.name, 'audio.wav');
  assert.equal(file.type, 'audio/wav');
});

test('M4A vai como audio.m4a; formato desconhecido cai em audio.mp3', async () => {
  const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(32)]);
  const { c, calls } = client(async () => ok());
  await c.transcribe(m4a, '');
  await c.transcribe(Buffer.from('mp3'), '');
  const [a, b] = calls.map((x) => (x.init.body as FormData).get('file') as File);
  assert.deepEqual([a.name, a.type], ['audio.m4a', 'audio/mp4']);
  assert.deepEqual([b.name, b.type], ['audio.mp3', 'audio/mpeg']);
});

test('expõe o limite de 25 MB para o download do worker', () => {
  assert.equal(new OpenAiTranscriberClient(KEY).maxAudioBytes, OPENAI_MAX_AUDIO_BYTES);
});

test('mapeia duration e words da resposta', async () => {
  const { c } = client(async () => ok());
  const out = await c.transcribe(Buffer.from('mp3'), '');
  assert.deepEqual(out, {
    words: [
      { word: 'luz', start: 1, end: 1.5 },
      { word: 'da', start: 1.5, end: 1.7 },
      { word: 'manhã', start: 1.7, end: 2.4 },
    ],
    durationSeconds: 187.4,
  });
});

test('descarta palavras malformadas e duration ausente vira 0', async () => {
  const { c } = client(async () => Response.json({ words: [{ word: 'ok', start: 1, end: 2 }, { word: 'x' }, null] }));
  assert.deepEqual(await c.transcribe(Buffer.from('mp3'), ''), { words: [{ word: 'ok', start: 1, end: 2 }], durationSeconds: 0 });
});

test('o prompt é cortado em 600 caracteres (o começo da letra)', async () => {
  assert.equal(OPENAI_MAX_PROMPT, 600);
  const letra = Array.from({ length: 100 }, (_, i) => `linha ${i} da letra do louvor`).join('\n');
  const { c, calls } = client(async () => ok());
  await c.transcribe(Buffer.from('mp3'), letra);
  const prompt = (calls[0].init.body as FormData).get('prompt') as string;
  assert.ok(prompt.length <= 600, `prompt com ${prompt.length} caracteres`);
  assert.ok(prompt.length > 500);
  assert.ok(prompt.startsWith('linha 0 da letra do louvor\nlinha 1'));
  assert.ok(letra.startsWith(prompt));
});

test('áudio acima de 25 MB é recusado sem chamar a API', async () => {
  assert.equal(OPENAI_MAX_AUDIO_BYTES, 25 * 1024 * 1024);
  const { c, calls } = client(async () => ok());
  await assert.rejects(c.transcribe(Buffer.alloc(OPENAI_MAX_AUDIO_BYTES + 1), ''), AudioTooLargeForTranscription);
  assert.equal(calls.length, 0);
});

test('áudio com exatamente 25 MB vai para a API', async () => {
  const { c, calls } = client(async () => ok());
  await c.transcribe(Buffer.alloc(OPENAI_MAX_AUDIO_BYTES), '');
  assert.equal(calls.length, 1);
});

test('401 e 403 → TranscriberAuthError, sem a chave na mensagem', async () => {
  for (const status of [401, 403]) {
    const body = JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}`, code: 'invalid_api_key' } });
    const { c } = client(async () => new Response(body, { status }));
    await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), (e: unknown) => {
      assert.ok(e instanceof TranscriberAuthError, `status ${status}`);
      semChave(e);
      return true;
    });
  }
});

test('429 → TranscriberQuotaExceeded', async () => {
  const { c } = client(async () => new Response('{"error":{"code":"insufficient_quota"}}', { status: 429 }));
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), TranscriberQuotaExceeded);
});

test('413 → AudioTooLargeForTranscription', async () => {
  const { c } = client(async () => new Response('', { status: 413 }));
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), AudioTooLargeForTranscription);
});

test('500 e 503 → TranscriberUnavailable', async () => {
  for (const status of [500, 503]) {
    const { c } = client(async () => new Response('erro', { status }));
    await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), TranscriberUnavailable);
  }
});

test('erro de rede → TranscriberUnavailable, sem a chave na mensagem', async () => {
  const { c } = client(async () => {
    throw new TypeError(`fetch failed (Bearer ${KEY})`);
  });
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), (e: unknown) => {
    assert.ok(e instanceof TranscriberUnavailable);
    semChave(e);
    return true;
  });
});

test('timeout → TranscriberTimeout', async () => {
  const { c } = client(async () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  });
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), TranscriberTimeout);
});

test('outro erro HTTP (400) → Error comum com o status, sem a chave', async () => {
  const body = JSON.stringify({ error: { message: `Invalid file format. key=${KEY}` } });
  const { c } = client(async () => new Response(body, { status: 400 }));
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), (e: unknown) => {
    assert.ok(!(e instanceof TranscriberUnavailable));
    assert.match((e as Error).message, /400/);
    semChave(e);
    return true;
  });
});
