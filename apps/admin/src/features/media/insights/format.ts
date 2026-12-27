import type { StatItem } from "@/components/kit";

export type Preset = "30d" | "90d" | "year";

const DAY_MS = 86_400_000;
const FEW = "poucos dados";
const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Hoje em Brasília, `AAAA-MM-DD`. */
export const todayInBrasilia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

export function presetRange(preset: Preset, today: string): { from: string; to: string } {
  if (preset === "year") return { from: `${today.slice(0, 4)}-01-01`, to: today };
  const back = preset === "30d" ? 30 : 90;
  return { from: new Date(Date.parse(`${today}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10), to: today };
}

export const numberText = (v: number | null) => (v === null ? FEW : number.format(v));
export const daysText = (v: number | null) => (v === null ? FEW : `${number.format(v)} ${v === 1 ? "dia" : "dias"}`);
export const rateText = (v: number | null) => (v === null ? FEW : `${Math.round(v * 100)}%`);

/** Variação sobre o período anterior; `better` diz para que lado é bom. Sem os dois números, nada. */
export function delta(
  value: number | null,
  previous: number | null | undefined,
  better: "up" | "down",
  kind: "number" | "rate" = "number",
): Pick<StatItem, "change" | "changeType"> {
  if (value === null || previous === null || previous === undefined) return {};
  const diff = kind === "rate" ? Math.round((value - previous) * 100) : Math.round((value - previous) * 10) / 10;
  if (diff === 0) return { change: "igual ao período anterior", changeType: "neutral" };
  const unit = kind === "rate" ? (Math.abs(diff) === 1 ? " ponto" : " pontos") : "";
  return {
    change: `${diff > 0 ? "+" : "-"}${number.format(Math.abs(diff))}${unit} sobre o período anterior`,
    changeType: diff > 0 === (better === "up") ? "positive" : "negative",
  };
}
