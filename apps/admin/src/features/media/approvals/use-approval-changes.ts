import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { taskKeys } from "../tasks/api";
import { approvalKeys } from "./api";

/**
 * Roda uma escrita da aprovação e relê as versões, o quadro e o cartão, tenha dado certo ou não: quem falhou por
 * conflito precisa ver o que mudou. O erro segue para quem chamou, que o mostra.
 */
export function useApprovalChanges(taskId: string) {
  const qc = useQueryClient();
  return useCallback(
    async <T,>(work: () => Promise<T>): Promise<T> => {
      try {
        return await work();
      } finally {
        void qc.invalidateQueries({ queryKey: approvalKeys.list(taskId) });
        void qc.invalidateQueries({ queryKey: taskKeys.all });
      }
    },
    [qc, taskId],
  );
}
