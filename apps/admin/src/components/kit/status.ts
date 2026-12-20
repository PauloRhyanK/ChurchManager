import type { LucideIcon } from "lucide-react";
import type { StatusTone } from "./StatusBadge";

/** Mapa de situações de um domínio: valor da API → rótulo, tom e ícone do selo. */
export type StatusMap<K extends string = string> = Record<K, { label: string; tone: StatusTone; icon?: LucideIcon }>;

/** Props do `StatusBadge` para um valor; valor desconhecido aparece cru, em tom neutro. */
export function statusProps(map: StatusMap, value: string | null | undefined) {
  if (!value) return { label: "—", tone: "neutral" as StatusTone };
  return map[value] ?? { label: value, tone: "neutral" as StatusTone };
}
