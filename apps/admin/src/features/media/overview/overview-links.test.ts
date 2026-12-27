import { expect, it } from "vitest";
import { overviewLinks } from "./overview-links";

it("cada número leva à lista com o mesmo filtro da conta", () => {
  expect(overviewLinks).toEqual({
    inbox: "/midia/pedidos?status=RECEIVED",
    inboxNeedsInfo: "/midia/pedidos?status=NEEDS_INFO",
    inProduction: "/midia/demandas/lista?status=TODO,IN_PROGRESS,CHANGES_REQUESTED",
    waitingApproval: "/midia/demandas/lista?status=IN_APPROVAL",
    late: "/midia/demandas/lista?dueState=LATE",
    mine: "/midia/demandas/lista?assigneeId=me&status=TODO,IN_PROGRESS,IN_APPROVAL,CHANGES_REQUESTED,APPROVED",
    toApprove: "/midia/demandas?toApprove=true",
    uploads: "/midia/acervo/recebidos?pending=true",
    JOBS_FAILED: "/midia/acervo?status=FAILED",
    RULES_DISABLED: "/midia/configuracoes?aba=regras",
    ALBUMS_OVERDUE: "/midia/fotos",
  });
});
