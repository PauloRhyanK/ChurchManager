import { formatDate } from "@/lib/format";
import { MEDIA_TASK_STATUS } from "./labels";
import type { MediaTaskStatus, TaskActivityItem } from "./types";

const label = (status: MediaTaskStatus | null | undefined) => (status ? (MEDIA_TASK_STATUS[status]?.label ?? status) : "—");

/**
 * Frase de um item do histórico. Tipo que esta tela não conhece aparece cru. `names` (id → nome da equipe) troca
 * "Trocou o responsável" por "Passou para Fulano".
 */
export function activityText(item: TaskActivityItem, names?: ReadonlyMap<string, string>): string {
  const meta = item.meta ?? {};
  const day = (value: unknown) => formatDate(typeof value === "string" ? value : null);
  const reason = typeof meta.reason === "string" ? meta.reason : "";
  switch (item.kind) {
    case "CREATED":
      return "Criou a demanda";
    case "STATUS_CHANGED": {
      const manual = meta.manual ? ` (manual${reason && `: ${reason}`})` : "";
      return `Moveu de ${label(item.fromStatus)} para ${label(item.toStatus)}${manual}`;
    }
    case "ASSIGNED": {
      if (!meta.to) return "Tirou o responsável";
      const name = names?.get(String(meta.to));
      return name ? `Passou para ${name}` : "Trocou o responsável";
    }
    case "DUE_CHANGED":
      return meta.to ? `Mudou o prazo para ${day(meta.to)}` : "Tirou o prazo";
    case "PUBLISHED":
      return "Publicou";
    case "CANCELED":
      return reason ? `Cancelou: ${reason}` : "Cancelou a demanda";
    case "REOPENED":
      return "Reabriu a demanda";
    case "DUE_REMINDER":
      return `Lembrete enviado: prazo em ${day(meta.dueDate)}`;
    case "OVERDUE_NOTICE":
      return `Aviso de atraso enviado: prazo era ${day(meta.dueDate)}`;
    case "RULE_NOTIFIED":
      return "Aviso enviado";
    case "RULE_CHECKLIST_ADDED": {
      const items = Array.isArray(meta.items) ? meta.items.join(", ") : "";
      return `Itens acrescentados ao checklist${items && `: ${items}`}`;
    }
    default:
      return item.kind ?? "";
  }
}
