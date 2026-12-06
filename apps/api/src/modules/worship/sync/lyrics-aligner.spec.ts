import assert from 'node:assert/strict';
import test from 'node:test';
import { AlignSlide, TranscriptWord, alignLyrics, wordSimilarity } from './lyrics-aligner';

/** Palavras transcritas a partir de `inicio`, uma a cada `passo` segundos. */
function words(texto: string, inicio: number, passo = 0.5): TranscriptWord[] {
  return texto
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      const start = Math.round((inicio + i * passo) * 1000) / 1000;
      return { word, start, end: Math.round((start + passo * 0.8) * 1000) / 1000 };
    });
}

function slides(...texts: string[]): AlignSlide[] {
  return texts.map((text, index) => ({ index, text }));
}

const A = 'louvor ao rei dos reis';
const B = 'glorifica o senhor nosso deus';
const C = 'santo santo santo e o cordeiro';
const REFRAO = 'aleluia aleluia ao que vive para sempre';

test('alinha slides em ordem com tempos do início de cada trecho', () => {
  const t = [...words(A, 10), ...words(B, 20), ...words(C, 30)];
  const r = alignLyrics(slides(A, B, C), t, 60);
  assert.deepEqual(r.times, [10, 20, 30]);
  assert.deepEqual(r.confidence, [1, 1, 1]);
});

test('tolera palavras erradas (glorifica ≈ glorificar, senhor ≈ sinhor)', () => {
  const t = [...words(A, 10), ...words('glorificar o sinhor nosso deus', 20), ...words(C, 30)];
  const r = alignLyrics(slides(A, B, C), t, 60);
  assert.deepEqual(r.times, [10, 20, 30]);
  assert.equal(r.confidence[1], 1);
});

test('refrão repetido na letra casa com ocorrências sucessivas', () => {
  const t = [...words(A, 10), ...words(REFRAO, 20), ...words(B, 40), ...words(REFRAO, 50)];
  const r = alignLyrics(slides(A, REFRAO, B, REFRAO), t, 90);
  assert.deepEqual(r.times, [10, 20, 40, 50]);
});

test('refrão cantado uma vez a mais na gravação não desloca os slides seguintes', () => {
  const t = [...words(A, 10), ...words(REFRAO, 20), ...words(REFRAO, 30), ...words(B, 45), ...words(C, 55)];
  const r = alignLyrics(slides(A, REFRAO, B, C), t, 90);
  assert.equal(r.times[0], 10);
  assert.ok(r.times[1] === 20 || r.times[1] === 30, `refrão em ${r.times[1]}`);
  assert.equal(r.times[2], 45);
  assert.equal(r.times[3], 55);
});

test('fala no meio (transcrição extra) é pulada', () => {
  const fala = 'irmãos vamos levantar as mãos agora mesmo para adorar';
  const t = [...words(A, 10), ...words(fala, 15), ...words(B, 25), ...words(C, 35)];
  const r = alignLyrics(slides(A, B, C), t, 60);
  assert.deepEqual(r.times, [10, 25, 35]);
});

test('estrofe cortada pela banda fica null e as demais seguem', () => {
  const t = [...words(A, 10), ...words(C, 30)];
  const r = alignLyrics(slides(A, B, C), t, 60);
  assert.deepEqual(r.times, [10, null, 30]);
  assert.ok(r.confidence[1] < 0.4);
});

test('slide instrumental (sem palavras) fica null', () => {
  const t = [...words(A, 10), ...words(B, 30)];
  const r = alignLyrics(slides(A, '', B), t, 60);
  assert.deepEqual(r.times, [10, null, 30]);
  assert.equal(r.confidence[1], 0);
});

test('primeira palavra do slide não ouvida recua 0,3 s por palavra', () => {
  const t = [...words(A, 10), ...words('senhor nosso deus', 20)];
  const r = alignLyrics(slides(A, B), t, 60);
  // "glorifica o" não ouvidas: a primeira casada ("senhor") está na posição 2.
  assert.equal(r.times[1], 19.4);
  assert.equal(r.confidence[1], 0.6);
});

test('recuo não passa do slide anterior + intervalo mínimo nem abaixo de zero', () => {
  const t = [...words('rei dos reis', 0.3, 0.1), ...words('nosso deus', 0.65, 0.1)];
  const r = alignLyrics(slides(A, B), t, 60);
  // A: "rei" na posição 2 → 0,3 − 0,6 < 0 → 0. B: "nosso" na posição 3 → 0,65 − 0,9 → anterior + 0,1.
  assert.deepEqual(r.times, [0, 0.1]);
});

test('tempos saem estritamente crescentes e dentro da duração', () => {
  const t = [...words(A, 10), ...words(B, 20), ...words(C, 30)];
  const r = alignLyrics(slides(A, B, C), t, 25);
  assert.deepEqual(r.times, [10, 20, null]);
  const big = alignLyrics(slides(A, REFRAO, B, REFRAO, C), [...words(A, 3.333), ...words(REFRAO, 7.777), ...words(B, 11.111), ...words(REFRAO, 15.555), ...words(C, 19.999)], null);
  const vals = big.times.filter((x): x is number => x !== null);
  assert.equal(vals.length, 5);
  for (let i = 1; i < vals.length; i++) assert.ok(vals[i] >= vals[i - 1] + 0.1 - 1e-9);
  for (const v of vals) assert.equal(v, Math.round(v * 100) / 100);
});

test('transcrição vazia → todos null', () => {
  const r = alignLyrics(slides(A, B), [], 60);
  assert.deepEqual(r.times, [null, null]);
  assert.deepEqual(r.confidence, [0, 0]);
});

test("wordSimilarity('louvor','louvor') = 1, ('a','b') < 0.7", () => {
  assert.equal(wordSimilarity('louvor', 'louvor'), 1);
  assert.ok(wordSimilarity('a', 'b') < 0.7);
  assert.ok(wordSimilarity('glorifica', 'glorificar') >= 0.7);
  assert.ok(wordSimilarity('senhor', 'sinhor') >= 0.7);
});

test('desempenho: 600 palavras de letra × 1500 transcritas em menos de 2 s', () => {
  const vocab = ['louvor', 'santo', 'gloria', 'senhor', 'deus', 'aleluia', 'rei', 'cordeiro', 'graca', 'amor', 'fiel', 'jesus'];
  const lyric: AlignSlide[] = [];
  for (let s = 0; s < 60; s++) {
    lyric.push({ index: s, text: Array.from({ length: 10 }, (_, k) => vocab[(s * 7 + k * 3) % vocab.length]).join(' ') });
  }
  const t: TranscriptWord[] = Array.from({ length: 1500 }, (_, k) => ({ word: vocab[(k * 5) % vocab.length], start: k * 0.4, end: k * 0.4 + 0.3 }));
  const t0 = performance.now();
  const r = alignLyrics(lyric, t, 600);
  const ms = performance.now() - t0;
  assert.equal(r.times.length, 60);
  assert.ok(ms < 2000, `levou ${ms.toFixed(0)} ms`);
});
