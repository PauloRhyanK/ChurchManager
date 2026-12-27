import { parseCsv } from "@/features/members/import/sheet";
import { parseMoneyToCents } from "@/lib/format";

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Decodifica o CSV: UTF-8 e, se der erro, Windows-1252 (padrão dos extratos exportados pelos bancos). */
export async function readCsvFile(file: File): Promise<string[][]> {
  const buf = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("windows-1252").decode(buf);
  }
  return parseCsv(text);
}

/** "31/12/2026", "31/12/26", "31-12-2026" ou "2026-12-31" → "AAAA-MM-DD"; `null` se não for data. */
export function parseBrDate(text: string): string | null {
  const t = text.trim().slice(0, 10);
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t))) {
    d = Number(r[1]);
    m = Number(r[2]);
    y = r[3].length === 2 ? 2000 + Number(r[3]) : Number(r[3]);
  } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export type AmountMode = "single" | "split";

export interface CsvMapping {
  date: number;
  memo: number;
  mode: AmountMode;
  /** Coluna de valor único (débitos negativos). */
  amount: number;
  credit: number;
  debit: number;
}

/** Adivinha as colunas pelo cabeçalho; -1 = não achou. */
export function guessMapping(header: string[]): CsvMapping {
  const find = (...keys: string[]) => header.findIndex((h) => keys.some((k) => norm(h).includes(k)));
  const credit = find("credito", "entrada");
  const debit = find("debito", "saida");
  const amount = find("valor", "amount", "montante");
  return {
    date: find("data", "date"),
    memo: find("descri", "historico", "memo", "lancamento", "detalhe"),
    mode: amount < 0 && credit >= 0 && debit >= 0 ? "split" : "single",
    amount,
    credit,
    debit,
  };
}

export interface CsvLine {
  postedAt: string;
  amountCents: number;
  memo: string | null;
}

/** Aplica o mapeamento às linhas de dados. Linhas sem data ou sem valor (saldo, totais) são descartadas. */
export function mapCsv(rows: string[][], m: CsvMapping): { lines: CsvLine[]; skipped: number } {
  const lines: CsvLine[] = [];
  let skipped = 0;
  for (const row of rows) {
    const postedAt = m.date >= 0 ? parseBrDate(row[m.date] ?? "") : null;
    let cents: number | null = null;
    if (m.mode === "single") cents = m.amount >= 0 ? parseMoneyToCents(row[m.amount]) : null;
    else {
      const c = m.credit >= 0 ? parseMoneyToCents(row[m.credit]) : null;
      const d = m.debit >= 0 ? parseMoneyToCents(row[m.debit]) : null;
      if (c) cents = Math.abs(c);
      else if (d) cents = -Math.abs(d);
    }
    if (!postedAt || cents === null || cents === 0) {
      skipped += 1;
      continue;
    }
    const memo = m.memo >= 0 ? (row[m.memo] ?? "").trim().slice(0, 255) || null : null;
    lines.push({ postedAt, amountCents: cents, memo });
  }
  return { lines, skipped };
}
