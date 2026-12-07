import { plain } from '../lyrics-organizer';
import { MIN_SLIDE_GAP } from '../timing-learning';

/** Palavra devolvida pelo transcritor, com início e fim em segundos. */
export interface TranscriptWord {
  word: string;
  start: number;
  end: number;
}

/** Slide da letra: linhas unidas por espaço. */
export interface AlignSlide {
  index: number;
  text: string;
}

/** Um tempo (ou null) e uma confiança por slide, na ordem recebida. */
export interface AlignResult {
  times: (number | null)[];
  confidence: number[];
}

const MIN_SIMILARITY = 0.7;
const MIN_CONFIDENCE = 0.4;
const BACKOFF_PER_WORD = 0.3;
const MATCH_WEIGHT = 2;
const SKIP_TRANSCRIPT = -0.1;
const SKIP_LYRIC = -1;

// Direções do backtrack.
const FROM_MATCH = 1;
const FROM_SKIP_T = 2;
const FROM_SKIP_L = 3;

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** Semelhança entre duas palavras (0..1): 1 − distância de edição / tamanho da maior, após normalizar. */
export function wordSimilarity(a: string, b: string): number {
  const x = plain(a);
  const y = plain(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Alinha as palavras da letra com as da transcrição (programação dinâmica com início e fim livres na
 * transcrição) e devolve o tempo de entrada de cada slide. Slide pouco ouvido, sem palavras ou com
 * tempo incoerente fica null.
 */
export function alignLyrics(slides: AlignSlide[], words: TranscriptWord[], durationSeconds: number | null): AlignResult {
  // Palavras da letra, cada uma com o slide (posição no array) e a posição dentro do slide.
  const lyric: { word: string; slide: number; pos: number }[] = [];
  const slideWordCount = slides.map((s, si) => {
    let pos = 0;
    for (const raw of s.text.split(/\s+/)) {
      const w = plain(raw);
      if (w) lyric.push({ word: w, slide: si, pos: pos++ });
    }
    return pos;
  });
  const transcript = words.map((w) => ({ word: plain(w.word), start: w.start })).filter((w) => w.word);

  const nL = lyric.length;
  const nT = transcript.length;
  const matchedAt: number[] = new Array(nL).fill(-1);

  if (nL && nT) {
    // Semelhança calculada uma vez por par de palavras distintas.
    const lIds = new Map<string, number>();
    const tIds = new Map<string, number>();
    const lId = lyric.map((l) => lIds.get(l.word) ?? (lIds.set(l.word, lIds.size), lIds.size - 1));
    const tId = transcript.map((t) => tIds.get(t.word) ?? (tIds.set(t.word, tIds.size), tIds.size - 1));
    const lWords = [...lIds.keys()];
    const tWords = [...tIds.keys()];
    const sim = new Float64Array(lWords.length * tWords.length);
    for (let a = 0; a < lWords.length; a++) {
      for (let b = 0; b < tWords.length; b++) {
        // A diferença de tamanho já limita a semelhança: pula o cálculo quando não há como chegar a 0,7.
        const la = lWords[a].length;
        const lb = tWords[b].length;
        if (1 - Math.abs(la - lb) / Math.max(la, lb) < MIN_SIMILARITY) continue;
        const s = wordSimilarity(lWords[a], tWords[b]);
        sim[a * tWords.length + b] = s >= MIN_SIMILARITY ? s : 0;
      }
    }

    const width = nT + 1;
    const dir = new Uint8Array((nL + 1) * width);
    let prev = new Float64Array(width); // DP[0][j] = 0: início livre na transcrição.
    let cur = new Float64Array(width);
    for (let i = 1; i <= nL; i++) {
      cur[0] = prev[0] + SKIP_LYRIC;
      dir[i * width] = FROM_SKIP_L;
      const rowSim = lId[i - 1] * tWords.length;
      for (let j = 1; j <= nT; j++) {
        let best = prev[j] + SKIP_LYRIC;
        let from = FROM_SKIP_L;
        const skipT = cur[j - 1] + SKIP_TRANSCRIPT;
        if (skipT > best) {
          best = skipT;
          from = FROM_SKIP_T;
        }
        const s = sim[rowSim + tId[j - 1]];
        if (s > 0) {
          const m = prev[j - 1] + MATCH_WEIGHT * s;
          if (m >= best) {
            best = m;
            from = FROM_MATCH;
          }
        }
        cur[j] = best;
        dir[i * width + j] = from;
      }
      [prev, cur] = [cur, prev];
    }

    // Fim livre na transcrição: melhor coluna da última linha.
    let j = 0;
    for (let k = 1; k <= nT; k++) if (prev[k] > prev[j]) j = k;
    let i = nL;
    while (i > 0) {
      const d = dir[i * width + j];
      if (d === FROM_MATCH) {
        matchedAt[i - 1] = j - 1;
        i--;
        j--;
      } else if (d === FROM_SKIP_T) {
        j--;
      } else {
        i--;
      }
    }
  }

  // Confiança e primeira palavra casada de cada slide.
  const matched = new Array<number>(slides.length).fill(0);
  const first: ({ k: number; pos: number } | null)[] = slides.map(() => null);
  lyric.forEach((l, idx) => {
    const k = matchedAt[idx];
    if (k < 0) return;
    matched[l.slide]++;
    if (!first[l.slide]) first[l.slide] = { k, pos: l.pos };
  });
  const confidence = slides.map((_, si) => (slideWordCount[si] ? matched[si] / slideWordCount[si] : 0));

  const times: (number | null)[] = [];
  let previous: number | null = null;
  for (let si = 0; si < slides.length; si++) {
    const f = first[si];
    if (!f || confidence[si] < MIN_CONFIDENCE) {
      times.push(null);
      continue;
    }
    let t = transcript[f.k].start - BACKOFF_PER_WORD * f.pos;
    if (previous !== null) t = Math.max(t, previous + MIN_SLIDE_GAP);
    t = round2(Math.max(t, 0));
    // Filtro tolerante: fora do áudio ou sem folga para o anterior vira null.
    const outside = t < 0 || (durationSeconds !== null && t > durationSeconds);
    const notIncreasing = previous !== null && t < previous + MIN_SLIDE_GAP - 1e-9;
    if (outside || notIncreasing) {
      times.push(null);
      continue;
    }
    times.push(t);
    previous = t;
  }

  return { times, confidence };
}
