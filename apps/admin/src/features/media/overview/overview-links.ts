import { TASKS_PATH } from "../tasks/paths";
import type { AttentionKind } from "./types";

type LinkKey = "inbox" | "inboxNeedsInfo" | "inProduction" | "waitingApproval" | "late" | "mine" | "toApprove" | "uploads" | AttentionKind;

const LIST = `${TASKS_PATH}/lista`;

/** A lista atrás de cada número, com o filtro que a API usou para contar. */
export const overviewLinks: Record<LinkKey, string> = {
  inbox: "/midia/pedidos?status=RECEIVED",
  inboxNeedsInfo: "/midia/pedidos?status=NEEDS_INFO",
  inProduction: `${LIST}?status=TODO,IN_PROGRESS,CHANGES_REQUESTED`,
  waitingApproval: `${LIST}?status=IN_APPROVAL`,
  late: `${LIST}?dueState=LATE`,
  mine: `${LIST}?assigneeId=me&status=TODO,IN_PROGRESS,IN_APPROVAL,CHANGES_REQUESTED,APPROVED`,
  toApprove: `${TASKS_PATH}?toApprove=true`,
  uploads: "/midia/acervo/recebidos?pending=true",
  JOBS_FAILED: "/midia/acervo?status=FAILED",
  RULES_DISABLED: "/midia/configuracoes?aba=regras",
  ALBUMS_OVERDUE: "/midia/fotos",
};
