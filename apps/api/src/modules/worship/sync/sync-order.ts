import { deriveSong, type WorshipRow } from '../worship-document';
import { MIN_SLIDE_GAP } from '../timing-learning';

const EPS = 1e-9;

/**
 * A sincronização escreve ao lado dos tempos que ficaram (MANUAL e AI), então um tempo
 * SYNC pode cair antes do slide mantido anterior ou depois do seguinte. Esse tempo é
 * apagado (o slide fica sem tempo, para marcar à mão): só fica o SYNC que está entre
 * os tempos mantidos vizinhos com pelo menos `MIN_SLIDE_GAP` de folga. Não altera `rows`.
 */
export function dropUnorderedSyncTimes(rows: WorshipRow[]): { rows: WorshipRow[]; dropped: number } {
  const slides = deriveSong(rows).slides;
  const kept = slides.map((s) => (s.time !== null && s.timeSource !== 'SYNC' ? s.time : null));
  const drop = new Set<string>();

  slides.forEach((slide, i) => {
    if (slide.time === null || slide.timeSource !== 'SYNC') return;
    let previous: number | null = null;
    for (let j = i - 1; j >= 0 && previous === null; j--) previous = kept[j];
    let next: number | null = null;
    for (let j = i + 1; j < slides.length && next === null; j++) next = kept[j];
    const tooEarly = previous !== null && slide.time < previous + MIN_SLIDE_GAP - EPS;
    const tooLate = next !== null && slide.time > next - MIN_SLIDE_GAP + EPS;
    if (tooEarly || tooLate) drop.add(slide.rowId);
  });

  if (!drop.size) return { rows, dropped: 0 };
  const out = rows.map((row) => {
    if (!drop.has(row.id)) return row;
    const { time: _time, timeSource: _source, ...rest } = row;
    return rest;
  });
  return { rows: out, dropped: drop.size };
}
