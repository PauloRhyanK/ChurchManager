import type { MatchDecision, MatchItem } from "./types";

/** Na ordem em que as pessoas aparecem na lista. */
export function groupByMember(items: MatchItem[]): { member: MatchItem["member"]; items: MatchItem[] }[] {
  const groups = new Map<string, { member: MatchItem["member"]; items: MatchItem[] }>();
  for (const item of items) {
    const group = groups.get(item.member.id);
    if (group) group.items.push(item);
    else groups.set(item.member.id, { member: item.member, items: [item] });
  }
  return [...groups.values()];
}

/** `S` é a mesma pessoa · `N` não é · espaço pula. */
export function answerForKey(key: string): MatchDecision | "SKIP" | null {
  switch (key.toLowerCase()) {
    case "s":
      return "CONFIRM";
    case "n":
      return "REJECT";
    case " ":
      return "SKIP";
    default:
      return null;
  }
}

export function chunk<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}
