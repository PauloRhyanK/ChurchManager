import type { Paged, PagedParams } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../../api";
import type { Rule, RuleBody, RulePreview, RuleRun, RuleUpdate } from "./types";

const RULES = `${MEDIA_BASE}/rules`;

export const ruleKeys = {
  list: ["media", "rules", "list"] as const,
  runs: ["media", "rules", "runs"] as const,
};

export const rulesApi = {
  list: async (): Promise<Rule[]> => (await api.get(RULES)).data,
  create: async (body: RuleBody): Promise<Rule> => (await api.post(RULES, body)).data,
  update: async (id: string, body: RuleUpdate): Promise<Rule> => (await api.patch(`${RULES}/${id}`, body)).data,
  remove: async (id: string): Promise<{ ok: true }> => (await api.delete(`${RULES}/${id}`)).data,
  /** Todos os ids, na ordem nova. */
  reorder: async (ids: string[]): Promise<Rule[]> => (await api.put(`${RULES}/order`, { ids })).data,
  preview: async (body: RuleBody): Promise<RulePreview> => (await api.post(`${RULES}/preview`, body)).data,
  runs: async (p: PagedParams): Promise<Paged<RuleRun>> => (await api.get(`${RULES}/runs`, { params: { page: p.page, limit: p.limit } })).data,
};
