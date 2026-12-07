import assert from 'node:assert/strict';
import test from 'node:test';
import { TranscriberClient, TranscriberTimeout, TranscriberUnavailable } from './transcriber.client';

function client(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return impl(url, init);
  };
  return { c: new TranscriberClient('http://transcriber:8000/', 'segredo', fetchFn as typeof fetch), calls };
}

test('envia áudio e prompt em multipart com o token e devolve as palavras', async () => {
  const { c, calls } = client(async () =>
    Response.json({ words: [{ word: 'luz', start: 1, end: 1.5 }], durationSeconds: 120 }),
  );
  const out = await c.transcribe(Buffer.from('mp3'), 'Luz da manhã');
  assert.deepEqual(out, { words: [{ word: 'luz', start: 1, end: 1.5 }], durationSeconds: 120 });
  assert.equal(calls[0].url, 'http://transcriber:8000/transcribe');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer segredo');
  const form = calls[0].init.body as FormData;
  assert.equal(form.get('prompt'), 'Luz da manhã');
  assert.ok(form.get('audio') instanceof Blob);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('descarta palavras malformadas', async () => {
  const { c } = client(async () =>
    Response.json({ words: [{ word: 'ok', start: 1, end: 2 }, { word: 'x' }, null, { word: 'y', start: 'a', end: 1 }], durationSeconds: 'z' }),
  );
  const out = await c.transcribe(Buffer.from('mp3'), '');
  assert.deepEqual(out, { words: [{ word: 'ok', start: 1, end: 2 }], durationSeconds: 0 });
});

test('erro de rede → TranscriberUnavailable', async () => {
  const { c } = client(async () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), TranscriberUnavailable);
});

test('timeout → TranscriberTimeout', async () => {
  const { c } = client(async () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  });
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), TranscriberTimeout);
});

test('resposta de erro (401, 413) → Error comum com o status', async () => {
  const { c } = client(async () => new Response('{"detail":"Não autorizado"}', { status: 401 }));
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), (e: Error) => {
    assert.ok(!(e instanceof TranscriberUnavailable));
    assert.match(e.message, /401/);
    return true;
  });
});

test('502/503 → TranscriberUnavailable', async () => {
  const { c } = client(async () => new Response('', { status: 503 }));
  await assert.rejects(c.transcribe(Buffer.from('mp3'), ''), TranscriberUnavailable);
});
