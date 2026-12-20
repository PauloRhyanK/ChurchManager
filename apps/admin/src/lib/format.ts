/** Formatação compartilhada do painel: dinheiro em centavos, datas, CPF e telefone. */

const moneyBr = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const numberBr = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Centavos inteiros → "R$ 1.234,56". `null`/`undefined` viram "—". */
export function formatCents(cents: number | null | undefined, options: { symbol?: boolean } = {}): string {
  if (cents == null || !Number.isFinite(cents)) return "—";
  return options.symbol === false ? numberBr.format(cents / 100) : moneyBr.format(cents / 100);
}

/**
 * Texto digitado → centavos inteiros. Aceita "1.234,56", "R$ 1.234,56", "1234,5",
 * "1234.56" e sinal negativo. Devolve `null` para vazio ou inválido.
 */
export function parseMoneyToCents(text: string | null | undefined): number | null {
  if (text == null) return null;
  let raw = text.replace(/R\$/gi, "").replace(/\s|\u00a0/g, "");
  if (!raw) return null;
  const negative = raw.startsWith("-") || raw.startsWith("\u2212");
  raw = raw.replace(/^[-\u2212+]/, "");
  if (!/^[\d.,]+$/.test(raw)) return null;
  let normalized: string;
  if (raw.includes(",")) {
    // Formato brasileiro: ponto é milhar, vírgula é decimal.
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (/^\d+\.\d{1,2}$/.test(raw)) {
    // Um único ponto com 1 ou 2 casas: decimal ("1234.56").
    normalized = raw;
  } else {
    normalized = raw.replace(/\./g, "");
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return negative ? -cents : cents;
}

export type DateStyle = "short" | "long" | "datetime" | "month" | "dayMonth" | "time";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const dateFormats: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { day: "2-digit", month: "2-digit", year: "numeric" },
  long: { dateStyle: "long" },
  datetime: { dateStyle: "short", timeStyle: "short" },
  month: { month: "long", year: "numeric" },
  dayMonth: { day: "2-digit", month: "2-digit" },
  time: { timeStyle: "short" },
};

/**
 * Data em pt-BR. Aceita "YYYY-MM-DD" (sem fuso: não recua um dia), ISO com hora ou `Date`.
 * Estilos: short 20/12/2026 · long 20 de dezembro de 2026 · datetime 20/12/2026, 19:30 ·
 * month dezembro de 2026 · dayMonth 20/12 · time 19:30. Vazio ou inválido vira "—".
 */
export function formatDate(value: string | Date | null | undefined, style: DateStyle = "short"): string {
  if (value == null || value === "") return "—";
  let date: Date;
  let timeZone: string | undefined;
  if (value instanceof Date) {
    date = value;
  } else {
    const dateOnly = DATE_ONLY.exec(value);
    if (dateOnly) {
      date = new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])));
      timeZone = "UTC";
    } else {
      date = new Date(value);
    }
  }
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { ...dateFormats[style], timeZone }).format(date);
}

/** `Date` local → "YYYY-MM-DD" (o formato que a API e o `DateField` usam). */
export function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface DateRange {
  /** "YYYY-MM-DD" ou "" (sem limite). */
  from: string;
  /** "YYYY-MM-DD" ou "" (sem limite). */
  to: string;
}

/** Primeiro e último dia de um mês; `offset` 0 = mês atual, -1 = mês anterior. */
export function monthRange(offset = 0, base: Date = new Date()): DateRange {
  const first = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const last = new Date(base.getFullYear(), base.getMonth() + offset + 1, 0);
  return { from: toDateInputValue(first), to: toDateInputValue(last) };
}

export function onlyDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Dígitos → "123.456.789-09" (parcial enquanto digita). */
export function formatCpf(value: string | null | undefined): string {
  const d = onlyDigits(value).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Confere os dois dígitos verificadores. Use no `refine` do zod. */
export function isValidCpf(value: string | null | undefined): boolean {
  const d = onlyDigits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += Number(d[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

/** Dígitos com DDD → "(11) 91234-5678" ou "(11) 1234-5678" (parcial enquanto digita). */
export function formatPhone(value: string | null | undefined): string {
  const d = onlyDigits(value).slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  const ddd = d.slice(0, 2);
  const rest = d.slice(2);
  if (rest.length <= 4) return `(${ddd}) ${rest}`;
  const split = rest.length === 9 ? 5 : 4;
  if (rest.length <= split) return `(${ddd}) ${rest}`;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

/** Iniciais para avatar: "Maria da Silva" → "MS". */
export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
