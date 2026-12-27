import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/lib/api";
import { taskKeys, tasksApi } from "./api";
import type { TaskDetail, UpdateTaskBody } from "./types";

/** Escritas do cartão aberto: a resposta entra no cartão na hora, e o quadro, as listas e o histórico são relidos. */
export function useTaskChanges(id: string) {
  const qc = useQueryClient();

  const patch = useCallback(
    (part: Partial<TaskDetail>) => qc.setQueryData<TaskDetail>(taskKeys.detail(id), (task) => (task ? { ...task, ...part } : task)),
    [qc, id],
  );
  const reload = useCallback(() => void qc.invalidateQueries({ queryKey: taskKeys.all }), [qc]);

  /** Roda uma escrita; o que ela devolve muda no cartão. A falha vira aviso e o cartão é relido. */
  const run = useMutation({
    mutationFn: async (write: () => Promise<Partial<TaskDetail> | void>) => write(),
    onSuccess: (part) => {
      if (part) patch(part);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
    onSettled: reload,
  });

  return {
    saving: run.isPending,
    reload,
    /** Resolve `true` se gravou; nunca rejeita. */
    write: (work: () => Promise<Partial<TaskDetail> | void>): Promise<boolean> =>
      run.mutateAsync(work).then(
        () => true,
        () => false,
      ),
    /** Só o campo alterado vai no corpo. */
    update: (body: UpdateTaskBody): Promise<boolean> =>
      run.mutateAsync(() => tasksApi.update(id, body)).then(
        () => true,
        () => false,
      ),
  };
}

export type TaskChanges = ReturnType<typeof useTaskChanges>;
