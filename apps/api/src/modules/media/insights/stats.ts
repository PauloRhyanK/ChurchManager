const DAY_MS = 86_400_000;
/** Com menos casos que isto, média e mediana não dizem nada: vêm `null`. */
export const MIN_CASES = 3;

const round = (v: number, decimals: number) => Math.round((v + Number.EPSILON) * 10 ** decimals) / 10 ** decimals;

export function summarize(values: number[], decimals = 1): { n: number; avg: number | null; median: number | null } {
  const n = values.length;
  if (n < MIN_CASES) return { n, avg: null, median: null };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const median = n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { n, avg: round(sorted.reduce((sum, v) => sum + v, 0) / n, decimals), median: round(median, decimals) };
}

export type DaysSummary = { n: number; avgDays: number | null; medianDays: number | null };

export function summarizeDays(values: number[]): DaysSummary {
  const { n, avg, median } = summarize(values);
  return { n, avgDays: avg, medianDays: median };
}

/** Dias corridos entre dois instantes, com fração; nunca negativo. */
export function daysBetween(a: Date, b: Date): number {
  return Math.max(0, (b.getTime() - a.getTime()) / DAY_MS);
}

export function rate(count: number, n: number): number | null {
  return n === 0 ? null : round(count / n, 2);
}

export function groupBy<T, K>(rows: T[], keyOf: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
