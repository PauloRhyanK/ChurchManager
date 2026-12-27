import { eachDayOfInterval, endOfMonth, endOfWeek, startOfMonth, startOfWeek } from "date-fns";
import type { TaskCalendarItem } from "./types";

/** Semanas inteiras, de domingo a sábado, que cobrem o mês. */
export function monthGrid(month: Date): Date[] {
  return eachDayOfInterval({ start: startOfWeek(startOfMonth(month)), end: endOfWeek(endOfMonth(month)) });
}

export type DayTasks = { due: TaskCalendarItem[]; publish: TaskCalendarItem[] };

/** Cada demanda no dia do prazo e no da publicação. A chave é o dia da API, como texto: nenhum fuso o muda. */
export function placeOnDays(items: TaskCalendarItem[]): Map<string, DayTasks> {
  const days = new Map<string, DayTasks>();
  const put = (day: string | null, kind: keyof DayTasks, item: TaskCalendarItem) => {
    if (!day) return;
    const entry = days.get(day) ?? { due: [], publish: [] };
    entry[kind].push(item);
    days.set(day, entry);
  };
  for (const item of items) {
    put(item.dueDate, "due", item);
    put(item.publishDate, "publish", item);
  }
  return days;
}
