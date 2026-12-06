/**
 * Leitor de página do Cifra Club: da cifra (acordes sobre a letra) tira só a
 * letra, com as seções como cabeçalhos que o `lyrics-organizer` entende.
 * Puro: sem rede, sem dependência de HTML.
 */

export interface CifraParsed {
  title: string;
  artist: string;
  rawLyrics: string;
}

export class CifraParseError extends Error {
  constructor(message = 'Não foi possível ler a letra desta cifra.') {
    super(message);
    this.name = 'CifraParseError';
  }
}

const CHORD_SRC = '[A-G][#b]?(?:m|maj|min|dim|aug|sus|add|º|°)?\\d*(?:\\([^)]*\\))?(?:\\/[A-G][#b]?)?';
const CHORD_RE = new RegExp(`^${CHORD_SRC}$`);
const INLINE_CHORD_RE = new RegExp(`\\[${CHORD_SRC}\\]`, 'g');
const TAB_RE = /^[EADGBe]\|/;
const SKIP_RE = /^(?:Intro:|Solo:|Riff:|Tab\s*-)/i;
const HEADER_RE =
  /^\[?\s*(refr[aã]o|coro|ponte|pr[eé][- ]?refr[aã]o|(?:primeira|segunda|terceira)\s+parte|parte\s*\d+|verso\s*\d*|estrofe\s*\d*|intro(?:du[cç][aã]o)?|instrumental|final)\s*\]?\s*(?:\(?\s*(\d+)\s*x\s*\)?)?\s*:?$/i;

const ENTIDADES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aacute: 'á', agrave: 'à', acirc: 'â', atilde: 'ã', auml: 'ä',
  eacute: 'é', egrave: 'è', ecirc: 'ê', iacute: 'í', icirc: 'î',
  oacute: 'ó', ocirc: 'ô', otilde: 'õ', uacute: 'ú', ucirc: 'û', uuml: 'ü',
  ccedil: 'ç', ntilde: 'ñ',
  Aacute: 'Á', Agrave: 'À', Acirc: 'Â', Atilde: 'Ã', Eacute: 'É', Ecirc: 'Ê',
  Iacute: 'Í', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Uacute: 'Ú', Ccedil: 'Ç',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTIDADES[e] ?? all;
  });
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''));
}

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
    if (TAB_RE.test(line) || SKIP_RE.test(line)) continue;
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
  return stanzas.join('\n\n');
}

export function parseCifraHtml(html: string): CifraParsed {
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(html);
  if (!pre) throw new CifraParseError();
  const rawLyrics = parseCifraText(stripTags(pre[1]));
  if (!rawLyrics) throw new CifraParseError();
  const tag = (name: string) => {
    const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(html);
    return m ? stripTags(m[1]).replace(/\s+/g, ' ').trim() : '';
  };
  return { title: tag('h1'), artist: tag('h2'), rawLyrics };
}
