import { MEDIA_CHANNEL_LABELS, MEDIA_TASK_STATUS } from "../../tasks/labels";
import type { MediaTaskStatus } from "../../tasks/types";
import type { NotifyTarget, Rule } from "./types";

type Part = { text: string; strong?: boolean };

const TARGETS: Record<NotifyTarget, string> = {
  ASSIGNEE: "o responsável",
  COORDINATION: "a coordenação",
  TEAM: "a equipe inteira",
  REQUESTER: "quem pediu",
};

const strong = (text: string): Part => ({ text, strong: true });
const column = (s: MediaTaskStatus | null) => strong(s ? (MEDIA_TASK_STATUS[s]?.label ?? s) : "—");
const daysOf = (n: number | null) => strong(n === 1 ? "1 dia" : `${n ?? 0} dias`);

/** "a, b e c", com cada item em negrito. */
function listOf(items: string[], last: "e" | "ou"): Part[] {
  return items.flatMap((item, i): Part[] => {
    if (i === 0) return [strong(item)];
    return [{ text: i === items.length - 1 ? ` ${last} ` : ", " }, strong(item)];
  });
}

function filtersOf(rule: Rule): Part[] {
  const group = (lead: string, names: string[]): Part[] => (names.length > 0 ? [{ text: lead }, ...listOf(names, "ou")] : []);
  return [
    ...(rule.urgentOnly ? [{ text: " " }, strong("urgente")] : []),
    ...group(" de ", rule.pieceTypes.map((t) => t.name)),
    ...group(" para ", rule.channels.map((c) => MEDIA_CHANNEL_LABELS[c])),
    ...group(" do ministério ", rule.ministries.map((m) => m.name)),
  ];
}

function whenOf(rule: Rule): Part[] {
  const task: Part[] = [{ text: "uma demanda" }, ...filtersOf(rule)];
  switch (rule.trigger) {
    case "TASK_CREATED":
      return [{ text: "Quando " }, ...task, { text: " é criada, " }];
    case "TASK_MOVED":
      return [{ text: "Quando " }, ...task, { text: " chega a " }, column(rule.toStatus), { text: ", " }];
    case "TASK_STALE":
      return [{ text: "Quando " }, ...task, { text: " fica " }, daysOf(rule.days), { text: " parada em " }, column(rule.staleStatus), { text: ", " }];
    case "PUBLISH_DATE":
      return rule.daysBefore ? [daysOf(rule.daysBefore), { text: " antes de publicar " }, ...task, { text: ", " }] : [{ text: "No dia de publicar " }, ...task, { text: ", " }];
  }
}

function thenOf(rule: Rule): Part[] {
  switch (rule.action) {
    case "ASSIGN":
      return [{ text: "atribuir a " }, strong(rule.assignUser?.name ?? "—"), ...(rule.overwrite ? [{ text: ", mesmo que já tenha responsável" }] : [])];
    case "ADD_CHECKLIST":
      return [{ text: "acrescentar ao checklist " }, ...listOf(rule.checklistItems, "e")];
    case "NOTIFY":
      return [{ text: "avisar " }, ...listOf([...rule.notifyTo.map((t) => TARGETS[t]), ...rule.notifyEmails], "e")];
  }
}

/** A regra em uma frase; `strong` marca o que a coordenação escolheu. Trechos comuns seguidos viram um só. */
export function ruleSentence(rule: Rule): Part[] {
  return [...whenOf(rule), ...thenOf(rule), { text: "." }].reduce<Part[]>((out, part) => {
    const last = out[out.length - 1];
    if (last && !last.strong && !part.strong) last.text += part.text;
    else out.push({ ...part });
    return out;
  }, []);
}
