import { CUE_TARGET_LABEL, WorshipRow, deriveSong, holyricsText } from './worship-document';
import { parseCue, type OrganizedPart } from './lyrics-organizer';

export interface LyricsFormat {
  maxChars: number;
  maxLines: number;
}

/**
 * As partes do documento como o editor da Ponte trabalha: cada parte com as
 * suas linhas de letra, linha vazia entre slides e o recado como `//Alvo: texto`.
 * É o mesmo formato que `organizeParts` lê, então ida e volta não mexe nos slides.
 */
export function lyricsParts(rows: WorshipRow[]): (OrganizedPart & { name: string })[] {
  const { parts } = deriveSong(rows);
  const starts = new Map(parts.map((p) => [p.rowId, p]));
  const out: (OrganizedPart & { name: string })[] = [];
  for (const row of rows) {
    const derived = starts.get(row.id);
    if (derived) out.push({ kind: derived.kind, name: derived.name, lines: [] });
    const current = out[out.length - 1];
    if (!current) continue;
    const text = (row.text ?? '').trim();
    if (row.type === 'break' || (row.type === 'lyric' && !text)) {
      if (current.lines.length && current.lines[current.lines.length - 1] !== '') current.lines.push('');
    } else if (row.type === 'cue') {
      const target = row.target ?? 'ALL';
      const read = parseCue(text);
      // Só põe o "Alvo:" quando ler o recado sozinho daria outro alvo ou outro texto.
      current.lines.push(read.target === target && read.text === text ? `//${text}` : `//${CUE_TARGET_LABEL[target]}: ${text}`);
    } else {
      current.lines.push(text);
    }
  }
  for (const part of out) while (part.lines[part.lines.length - 1] === '') part.lines.pop();
  return out;
}

/** Partes, slides e texto do Holyrics de um documento: o que a Ponte mostra para revisão. */
export function ponteLyrics(rows: WorshipRow[], format: LyricsFormat) {
  const { slides } = deriveSong(rows);
  return {
    format,
    parts: lyricsParts(rows),
    slides: slides.map((s) => ({ index: s.index, part: s.part, lines: s.lines, cues: s.cues })),
    holyricsText: holyricsText(rows),
  };
}
