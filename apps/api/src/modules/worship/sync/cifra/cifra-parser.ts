/**
 * Leitor de cifra colada (copiada do Cifra Club): da cifra (acordes sobre a letra) tira só a
 * letra, com as seções como cabeçalhos que o `lyrics-organizer` entende.
 * Puro: sem rede, sem dependência de HTML.
 */

export class CifraParseError extends Error {
  constructor(message = 'Não foi possível ler a letra desta cifra.') {
    super(message);
    this.name = 'CifraParseError';
  }
}

const CHORD_SRC = '[A-G][#b]?(?:m|maj|min|dim|aug|sus|add|º|°)?\\d*(?:M|sus\\d*|add\\d+|\\+|-)?(?:\\([^)]*\\))?(?:\\/[A-G][#b]?)?';
const CHORD_RE = new RegExp(`^${CHORD_SRC}$`);
const INLINE_CHORD_RE = new RegExp(`\\[${CHORD_SRC}\\]`, 'g');
const TAB_RE = /^[EADGBe]\|/;
const SKIP_RE = /^(?:Intro:|Solo:|Riff:|Tab\s*-)/i;
// Sobras de quem copia a página no navegador (menus, créditos, tom, capotraste).
const JUNK_RE =
  /^(?:tom\s*:|capotraste|afina[cç][aã]o|composi[cç][aã]o|colabora[cç][aã]o|cifra\s*club|compartilhar|imprimir|exibir|vers[aã]o)/i;
const NO_LETTERS_RE = /^[^\p{L}]+$/u;
const HEADER_RE =
  /^\[?\s*(refr[aã]o|coro|ponte|pr[eé][- ]?refr[aã]o|(?:primeira|segunda|terceira)\s+parte|parte\s*\d+|verso\s*\d*|estrofe\s*\d*|intro(?:du[cç][aã]o)?|instrumental|final)\s*\]?\s*(?:\(?\s*(\d+)\s*x\s*\)?)?\s*:?$/i;

/** `pré-refrão` → `Pré-Refrão`; `parte 2` → `Parte 2`. */
function titleCase(name: string): string {
  return name
    .replace(/\s+/g, ' ')
    .replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())
    .replace(/^(Parte)(\d)/, '$1 $2')
    .replace(/^(Verso|Estrofe)(\d)/, '$1 $2');
}

function isChordLine(line: string): boolean {
  const tokens = line.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => CHORD_RE.test(t));
}

interface Block {
  header: string | null;
  repeat: number;
  lines: string[];
}

export function parseCifraText(text: string): string {
  const blocks: Block[] = [];
  let pending: { header: string; repeat: number } | null = null;
  let current: Block | null = null;
  const close = () => {
    if (current && current.lines.length) blocks.push(current);
    current = null;
  };

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/ /g, ' ').replace(/\t/g, ' ').trim();
    if (!line) {
      close();
      continue;
    }
    if (TAB_RE.test(line) || SKIP_RE.test(line) || JUNK_RE.test(line) || NO_LETTERS_RE.test(line)) continue;
    const h = HEADER_RE.exec(line);
    if (h) {
      close();
      pending = { header: `[${titleCase(h[1].trim())}]`, repeat: h[2] ? Math.min(parseInt(h[2], 10), 8) || 1 : 1 };
      continue;
    }
    if (isChordLine(line)) continue;
    const lyric = line.replace(INLINE_CHORD_RE, '').replace(/\s{2,}/g, ' ').trim();
    if (!lyric) continue;
    if (!current) {
      current = { header: pending?.header ?? null, repeat: pending?.repeat ?? 1, lines: [] };
      pending = null;
    }
    current.lines.push(lyric);
  }
  close();

  const stanzas: string[] = [];
  for (const b of blocks) {
    const body = (b.header ? [b.header, ...b.lines] : b.lines).join('\n');
    for (let i = 0; i < b.repeat; i++) stanzas.push(body);
  }
  if (!stanzas.length) throw new CifraParseError();
  return stanzas.join('\n\n');
}
