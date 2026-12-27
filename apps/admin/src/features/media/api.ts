import { api } from "@/lib/api";
import type { MediaAsset, MediaAssetStatusItem, MediaJobsSummary } from "./types";

export const MEDIA_BASE = "/admin/tenants/me/media";

/** Prefixo da API pública da Mídia; o `:slug` da página pública diz de qual igreja. */
export function mediaPublicBase(slug: string): string {
  return `/public/tenants/${slug}/media`;
}

export const mediaApi = {
  getAsset: async (id: string): Promise<MediaAsset> => (await api.get(`${MEDIA_BASE}/assets/${id}`)).data,
  /** Situação de vários arquivos de uma vez (ids separados por vírgula). */
  assetStatus: async (ids: string[]): Promise<MediaAssetStatusItem[]> =>
    (await api.get(`${MEDIA_BASE}/assets/status`, { params: { ids: ids.join(",") } })).data,
  reprocessAsset: async (id: string): Promise<MediaAsset> => (await api.post(`${MEDIA_BASE}/assets/${id}/reprocess`)).data,
  jobsSummary: async (): Promise<MediaJobsSummary> => (await api.get(`${MEDIA_BASE}/jobs/summary`)).data,
};
