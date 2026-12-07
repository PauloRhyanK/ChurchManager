import { deriveSong, type WorshipRow } from '../worship-document';

/**
 * Aplica os tempos da sincronização automática, um por slide (na ordem de `deriveSong`).
 * Só escreve em slide sem tempo ou com tempo vindo da própria sincronização (`SYNC`):
 * tempo marcado à mão (`MANUAL`) ou pela IA (`AI`) fica como está. Um `null` apaga o tempo
 * `SYNC` anterior (o alinhamento não achou o slide desta vez). Não altera `rows`.
 */
export function applySyncTimes(rows: WorshipRow[], times: (number | null)[]): { rows: WorshipRow[]; applied: number } {
  const slides = deriveSong(rows).slides;
  const byRow = new Map<string, number | null>();
  const writable = new Set<string>();
  slides.forEach((slide, i) => {
    if (i >= times.length) return;
    if (slide.time !== null && slide.timeSource !== 'SYNC') return;
    byRow.set(slide.rowId, times[i]);
    writable.add(slide.rowId);
  });

  let applied = 0;
  const out = rows.map((row) => {
    if (!writable.has(row.id)) return row;
    const time = byRow.get(row.id);
    if (typeof time === 'number' && Number.isFinite(time)) {
      applied += 1;
      return { ...row, time, timeSource: 'SYNC' as const };
    }
    if (row.timeSource === 'SYNC') {
      const { time: _time, timeSource: _source, ...rest } = row;
      return rest;
    }
    return row;
  });
  return { rows: out, applied };
}
