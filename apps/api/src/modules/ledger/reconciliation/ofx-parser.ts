import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

export interface ParsedBankLine {
  fitId: string;
  /** AAAA-MM-DD */
  postedAt: string;
  /** Positivo = crédito, negativo = débito. */
  amountCents: number;
  memo: string | null;
}

export interface ParsedStatement {
  lines: ParsedBankLine[];
  periodStart: string | null;
  periodEnd: string | null;
  /** Saldo final informado pelo banco, quando houver. */
  ledgerBalance: { cents: number; date: string | null } | null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, g: string) => {
    if (g[0] === '#') {
      const code = g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[g.toLowerCase()] ?? m;
  });
}

/** Lê os bytes do arquivo respeitando o CHARSET do cabeçalho (os bancos brasileiros costumam usar 1252). */
export function decodeOfx(buf: Buffer): string {
  const head = buf.subarray(0, 600).toString('latin1');
  const charset = /CHARSET:\s*(\S+)/i.exec(head)?.[1]?.toLowerCase();
  const xmlEnc = /<\?xml[^>]*encoding=["']([^"']+)["']/i.exec(head)?.[1]?.toLowerCase();
  const enc = xmlEnc ?? charset;
  if (enc && /utf-?8/.test(enc)) return new TextDecoder('utf-8').decode(buf);
  if (enc && /(1252|latin|8859|ascii|none)/.test(enc)) return new TextDecoder('windows-1252').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

/** DTPOSTED: AAAAMMDD[HHMMSS[.XXX]][fuso]. Só o dia importa (o extrato é por dia, sem fuso). */
export function ofxDay(raw: string | undefined): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec((raw ?? '').trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** "1234.56", "-1.234,56", "1,234.56", "12,5" → centavos. */
export function amountToCents(raw: string): number | null {
  let s = raw.trim().replace(/\s/g, '').replace(/^R\$/i, '');
  if (!/^[+-]?[\d.,]+$/.test(s)) return null;
  const sign = s.startsWith('-') ? -1 : 1;
  s = s.replace(/^[+-]/, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  const decPos = Math.max(lastDot, lastComma);
  let int = s;
  let frac = '';
  if (decPos >= 0) {
    // Separador repetido ("1.234.567") é milhar; com os dois tipos, vale o último; sozinho, é decimal.
    const repeated = s.split(s[decPos]).length > 2;
    if (!repeated || (lastDot >= 0 && lastComma >= 0)) {
      int = s.slice(0, decPos);
      frac = s.slice(decPos + 1);
    }
  }
  int = int.replace(/[.,]/g, '');
  if (int === '' && frac === '') return null;
  const cents = Number(int || '0') * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isFinite(cents) || cents > 2_000_000_000) return null;
  return sign * cents;
}

function tags(block: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /<([A-Za-z0-9.]+)>([^<\r\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const key = m[1].toUpperCase();
    if (!out.has(key)) out.set(key, decodeEntities(m[2]).trim());
  }
  return out;
}

function shortId(fitId: string, day: string, cents: number, memo: string | null): string {
  if (fitId && fitId.length <= 100) return fitId;
  return `h${createHash('sha1').update(`${fitId}|${day}|${cents}|${memo ?? ''}`).digest('hex').slice(0, 40)}`;
}

/**
 * Lê OFX 1.x (SGML, tags sem fechamento) e 2.x (XML). Itaú, Bradesco, BB, Caixa, Santander, Nubank,
 * Inter e Sicoob usam um dos dois formatos. Aceita extrato de conta e de cartão (`STMTTRN` nos dois).
 */
export function parseOfx(text: string): ParsedStatement {
  const body = text.includes('<OFX') || text.includes('<ofx') ? text.slice(text.search(/<OFX/i)) : text;
  if (!/<STMTTRN>/i.test(body)) {
    throw new BadRequestException('Arquivo OFX sem lançamentos. Confira se é um extrato (.ofx) do banco.');
  }
  const blocks = body.split(/<STMTTRN>/i).slice(1);
  const seen = new Map<string, number>();
  const lines: ParsedBankLine[] = [];
  for (const raw of blocks) {
    const cut = raw.search(/<\/STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|<\/STMTRS>|<LEDGERBAL>/i);
    const t = tags(cut >= 0 ? raw.slice(0, cut) : raw);
    const day = ofxDay(t.get('DTPOSTED'));
    const cents = amountToCents(t.get('TRNAMT') ?? '');
    if (!day || cents === null) continue;
    const name = t.get('NAME') ?? '';
    const memoRaw = t.get('MEMO') ?? '';
    const parts = [name, memoRaw].filter((p, i, a) => p && a.indexOf(p) === i);
    const memo = (parts.join(' - ') || t.get('CHECKNUM') || '').replace(/\s+/g, ' ').trim().slice(0, 255) || null;
    const base = shortId(t.get('FITID') ?? '', day, cents, memo);
    // Alguns bancos repetem o FITID em lançamentos diferentes do mesmo arquivo: numera as repetições.
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const fitId = n === 1 ? base : `${base.slice(0, 120)}#${n}`;
    lines.push({ fitId, postedAt: day, amountCents: cents, memo });
  }
  if (lines.length === 0) throw new BadRequestException('Nenhum lançamento válido no arquivo OFX.');
  const tail = tags(body.slice(Math.max(0, body.search(/<LEDGERBAL>/i))));
  const bal = /<LEDGERBAL>/i.test(body) ? amountToCents(tail.get('BALAMT') ?? '') : null;
  const head = tags(body.slice(0, Math.max(1, body.search(/<STMTTRN>/i))));
  const days = lines.map((l) => l.postedAt).sort();
  return {
    lines,
    periodStart: ofxDay(head.get('DTSTART')) ?? days[0],
    periodEnd: ofxDay(head.get('DTEND')) ?? days[days.length - 1],
    ledgerBalance: bal === null ? null : { cents: bal, date: ofxDay(tail.get('DTASOF')) },
  };
}

/** `fitId` estável para CSV: hash de data + valor + descrição + ordem entre linhas idênticas do arquivo. */
export function csvFitIds(rows: { postedAt: string; amountCents: number; memo: string | null }[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const key = `${r.postedAt}|${r.amountCents}|${(r.memo ?? '').trim().toLowerCase()}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return `csv-${createHash('sha1').update(`${key}|${n}`).digest('hex').slice(0, 32)}`;
  });
}
