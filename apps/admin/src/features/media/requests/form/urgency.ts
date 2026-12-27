/** Mesma conta de `request-rules.ts` da API: o aviso do painel bate com o que o servidor decide. */

const DAY_MS = 86_400_000;

/** Dia de hoje em Brasília, `YYYY-MM-DD`. */
export function todayInBrasilia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Dias inteiros de `fromYmd` até `toYmd` (negativo se `toYmd` for anterior). */
export function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / DAY_MS);
}

export function lateByDays(dueDate: string, minLeadDays: number, today: string): number {
  return Math.max(0, minLeadDays - daysBetween(today, dueDate));
}

export interface UrgencyLate {
  name: string;
  minLeadDays: number;
  lateByDays: number;
}

/** Peças (sem repetir tipo) cujo prazo mínimo não cabe até a data pedida. */
export function urgencyOf(
  items: { pieceTypeId: string }[],
  types: { id: string; name: string; minLeadDays: number }[],
  dueDate: string,
  today: string,
): { urgent: boolean; late: UrgencyLate[] } {
  const late: UrgencyLate[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.pieceTypeId)) continue;
    seen.add(item.pieceTypeId);
    const type = types.find((t) => t.id === item.pieceTypeId);
    if (!type) continue;
    const by = lateByDays(dueDate, type.minLeadDays, today);
    if (by > 0) late.push({ name: type.name, minLeadDays: type.minLeadDays, lateByDays: by });
  }
  return { urgent: late.length > 0, late };
}
