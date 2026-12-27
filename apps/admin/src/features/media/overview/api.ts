import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import type { Overview } from "./types";

export const overviewKey = ["media", "overview"] as const;

export const overviewApi = {
  get: async (): Promise<Overview> => (await api.get(`${MEDIA_BASE}/overview`)).data,
};
