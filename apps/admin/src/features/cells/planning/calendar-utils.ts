import { addDaysIso } from "../shared/helpers";
import { PLANNING_TYPES, type CalendarItem } from "../shared/types";

export const KIND_COLOR: Record<string, string> = {
  MEETING: "#6366f1",
  RECESS: "#6b7280",
  GENERAL_RECESS: "#374151",
  MULTIPLICATION: "#d97706",
  BIRTHDAY: "#db2777",
};
export const KIND_LABEL: Record<string, string> = {
  MEETING: "Reunião",
  RECESS: "Recesso",
  GENERAL_RECESS: "Recesso geral",
  MULTIPLICATION: "Multiplicação",
  BIRTHDAY: "Aniversário",
  PLANNING: "Planejamento",
};

export function itemColor(it: CalendarItem): string {
  if (it.kind === "PLANNING") return PLANNING_TYPES.find((t) => t.value === it.type)?.color ?? "#2563eb";
  return KIND_COLOR[it.kind] ?? "#2563eb";
}

/** `YYYY-MM` do mês e as datas da grade (domingo a sábado). */
export function monthWindow(month: string) {
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  const lastIso = `${month}-${String(last).padStart(2, "0")}`;
  const gridStart = addDaysIso(first, -new Date(y, m - 1, 1).getDay());
  const gridEnd = addDaysIso(lastIso, 6 - new Date(y, m - 1, last).getDay());
  return { first, lastIso, gridStart, gridEnd };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

