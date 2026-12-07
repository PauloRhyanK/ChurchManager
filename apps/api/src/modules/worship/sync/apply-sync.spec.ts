import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorshipRow } from '../worship-document';
import { applySyncTimes } from './apply-sync';

// Três slides: a (verso), c (verso, depois da quebra) e d (refrão).
function rows(times: Partial<Record<'a' | 'c' | 'd', Pick<WorshipRow, 'time' | 'timeSource'>>> = {}): WorshipRow[] {
  return [
    { id: 'a', type: 'lyric', text: 'Antes do sol nascer', part: { kind: 'VERSE', mood: 'WORSHIP' }, ...times.a },
    { id: 'b', type: 'lyric', text: 'Tu já estavas lá' },
    { id: 'x', type: 'break' },
    { id: 'c', type: 'lyric', text: 'Teu amor me alcançou', ...times.c },
    { id: 'd', type: 'lyric', text: 'És a luz da manhã', part: { kind: 'CHORUS', mood: 'CELEBRATION' }, ...times.d },
  ];
}

const byId = (list: WorshipRow[], id: string) => list.find((r) => r.id === id)!;

test('preenche slide sem tempo', () => {
  const { rows: out } = applySyncTimes(rows(), [1.5, 8, 15]);
  assert.deepEqual(
    ['a', 'c', 'd'].map((id) => [byId(out, id).time, byId(out, id).timeSource]),
    [[1.5, 'SYNC'], [8, 'SYNC'], [15, 'SYNC']],
  );
  // A linha do meio do slide não ganha tempo.
  assert.equal(byId(out, 'b').time, undefined);
});

test('substitui tempo SYNC', () => {
  const { rows: out } = applySyncTimes(rows({ c: { time: 7, timeSource: 'SYNC' } }), [null, 9, null]);
  assert.equal(byId(out, 'c').time, 9);
  assert.equal(byId(out, 'c').timeSource, 'SYNC');
});

test('não toca em MANUAL nem AI', () => {
  const input = rows({ a: { time: 1, timeSource: 'MANUAL' }, c: { time: 7, timeSource: 'AI' }, d: { time: 12 } });
  const { rows: out, applied } = applySyncTimes(input, [2, 8, 13]);
  assert.deepEqual(out, input);
  assert.equal(applied, 0);
});

test('null apaga tempo SYNC e mantém MANUAL', () => {
  const input = rows({ a: { time: 1, timeSource: 'MANUAL' }, c: { time: 7, timeSource: 'SYNC' } });
  const { rows: out, applied } = applySyncTimes(input, [null, null, null]);
  assert.equal(byId(out, 'a').time, 1);
  assert.equal(byId(out, 'a').timeSource, 'MANUAL');
  assert.equal('time' in byId(out, 'c'), false);
  assert.equal('timeSource' in byId(out, 'c'), false);
  assert.equal(applied, 0);
  // O resto da linha fica como estava.
  assert.equal(byId(out, 'c').text, 'Teu amor me alcançou');
});

test('applied conta só os escritos', () => {
  const input = rows({ a: { time: 1, timeSource: 'MANUAL' } });
  const { applied } = applySyncTimes(input, [2, 8, null]);
  assert.equal(applied, 1);
});

test('não altera o documento recebido', () => {
  const input = rows();
  const copy = structuredClone(input);
  applySyncTimes(input, [1, 2, 3]);
  assert.deepEqual(input, copy);
});
