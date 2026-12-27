import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import { retryUnlessClientError } from "../library/api";
import type { InsightsBlocks, InsightsParams } from "./types";

const get =
  <K extends keyof InsightsBlocks>(block: K) =>
  async ({ from, to, compare }: InsightsParams): Promise<InsightsBlocks[K]> =>
    (await api.get(`${MEDIA_BASE}/insights/${block}`, { params: { from, to, compare } })).data;

export const insightsApi = { requests: get("requests"), tasks: get("tasks"), approvals: get("approvals") };

/** Um bloco, pela sua rota: o que falha não esconde os outros. */
export function useInsights<K extends keyof InsightsBlocks>(block: K, params: InsightsParams) {
  const load = insightsApi[block] as (p: InsightsParams) => Promise<InsightsBlocks[K]>;
  return useQuery({
    queryKey: ["media", "insights", block, params],
    queryFn: () => load(params),
    staleTime: 60_000,
    // Período recusado (400) não melhora tentando de novo.
    retry: retryUnlessClientError,
  });
}
