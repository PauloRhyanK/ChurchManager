import assert from 'node:assert/strict';
import test from 'node:test';
import type { TimeSource, WorshipRow } from '../worship-document';
import { dropUnorderedSyncTimes } from './sync-order';

type T = { time: number; timeSource: TimeSource } | undefined;

// Quatro slides de uma linha cada, separados por quebra.
function rows(a: T, b: T, c: T, d: T): WorshipRow[] {
  return [
    { id: 'a', type: 'lyric', text: 'Um', part: { kind: 'VERSE', mood: 'WORSHIP' }, ...a },
    { id: 'x1', type: 'break' },
    { id: 'b', type: 'lyric', text: 'Dois', ...b },
    { id: 'x2', type: 'break' },
    { id: 'c', type: 'lyric', text: 'Três', ...c },
    { id: 'x3', type: 'break' },
    { id: 'd', type: 'lyric', text: 'Quatro', ...d },
  ];
}

const times = (list: WorshipRow[]) =>
  ['a', 'b', 'c', 'd'].map((id) => {
    const r = list.find((x) => x.id === id)!;
    return r.time === undefined ? null : [r.time, r.timeSource];
  });

const S = (time: number): T => ({ time, timeSource: 'SYNC' });
const M = (time: number): T => ({ time, timeSource: 'MANUAL' });

test('mantém SYNC em ordem com os tempos MANUAL vizinhos', () => {
  const out = dropUnorderedSyncTimes(rows(S(1), M(5), S(9), M(20)));
  assert.equal(out.dropped, 0);
  assert.deepEqual(times(out.rows), [[1, 'SYNC'], [5, 'MANUAL'], [9, 'SYNC'], [20, 'MANUAL']]);
});

test('apaga SYNC antes do MANUAL anterior', () => {
  const out = dropUnorderedSyncTimes(rows(M(10), S(4), S(12), undefined));
  assert.equal(out.dropped, 1);
  assert.deepEqual(times(out.rows), [[10, 'MANUAL'], null, [12, 'SYNC'], null]);
});

test('apaga SYNC depois do MANUAL seguinte, mesmo com slide sem tempo no meio', () => {
  const out = dropUnorderedSyncTimes(rows(S(30), undefined, M(20), S(25)));
  assert.equal(out.dropped, 0 + 1);
  assert.deepEqual(times(out.rows), [null, null, [20, 'MANUAL'], [25, 'SYNC']]);
});

test('exige o intervalo mínimo em relação ao tempo mantido (AI conta como mantido)', () => {
  const out = dropUnorderedSyncTimes(rows({ time: 10, timeSource: 'AI' }, S(10.05), S(10.1), M(10.15)));
  // 10.05 fica a menos de 0,1 s do AI; 10.1 fica a menos de 0,1 s do MANUAL seguinte.
  assert.equal(out.dropped, 2);
  assert.deepEqual(times(out.rows), [[10, 'AI'], null, null, [10.15, 'MANUAL']]);
});

test('não mexe em MANUAL fora de ordem nem em linhas sem tempo', () => {
  const input = rows(M(10), M(5), undefined, undefined);
  const out = dropUnorderedSyncTimes(input);
  assert.equal(out.dropped, 0);
  assert.deepEqual(out.rows, input);
});
