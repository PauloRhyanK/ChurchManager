import { onlyDigits } from "@/lib/format";
import { WEEKDAYS, type CellSummary } from "./types";

/** "Quarta · 19:30" */
export function whenLabel(c: Pick<CellSummary, "weekday" | "startsAt" | "endsAt">): string {
  if (c.weekday === null || c.weekday === undefined) return "Sem dia definido";
  const day = WEEKDAYS[c.weekday] ?? "";
  return c.startsAt ? `${day} · ${c.startsAt}${c.endsAt ? `–${c.endsAt}` : ""}` : day;
}

export function whatsappLink(phone: string | null | undefined): string | null {
  const d = onlyDigits(phone ?? "");
  return d.length >= 10 ? `https://wa.me/55${d}` : null;
}

/** Dias até o próximo aniversário (0 = hoje). `birthDate` = "YYYY-MM-DD". */
export function daysToBirthday(birthDate: string | null, today = new Date()): number | null {
  if (!birthDate) return null;
  const [, m, d] = birthDate.split("-").map(Number);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let next = new Date(start.getFullYear(), m - 1, d);
  if (next < start) next = new Date(start.getFullYear() + 1, m - 1, d);
  return Math.round((next.getTime() - start.getTime()) / 86_400_000);
}

export function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export const GOD_PRESENCE = [
  { value: 1, emoji: "😔", label: "Fraca" },
  { value: 2, emoji: "🙂", label: "Boa" },
  { value: 3, emoji: "🙌", label: "Marcante" },
];
