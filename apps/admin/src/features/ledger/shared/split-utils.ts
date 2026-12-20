import type { SplitRow } from "./types";

/** Divide `total` em `n` partes; a sobra de centavos vai para a última. */
export function evenSplit(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const parts = Array<number>(n).fill(base);
  parts[n - 1] += total - base * n;
  return parts;
}

/** Soma do rateio em centavos. */
export function splitSum(rows: SplitRow[]): number {
  return rows.reduce((s, r) => s + (r.amountCents ?? 0), 0);
}
