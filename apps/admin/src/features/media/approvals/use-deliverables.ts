import { useQuery } from "@tanstack/react-query";
import { retryUnlessClientError } from "../library/api";
import { approvalKeys, approvalsApi } from "./api";

const PROCESSING_POLL_MS = 5_000;

/** Versões da demanda, da mais nova para a mais antiga. Relê sozinha enquanto há arquivo processando. */
export function useDeliverables(taskId: string) {
  return useQuery({
    queryKey: approvalKeys.list(taskId),
    queryFn: () => approvalsApi.list(taskId),
    retry: retryUnlessClientError,
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.files.some((f) => f.asset.status === "PROCESSING")) ? PROCESSING_POLL_MS : false,
  });
}
