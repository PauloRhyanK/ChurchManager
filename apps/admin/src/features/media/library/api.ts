import axios, { type AxiosError } from "axios";
import type { Paged } from "@/components/kit";
import { api, getApiErrorMessage } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import type { MediaAsset } from "../types";
import { toFacetParams, toListParams } from "./filters";
import type {
  AssetFacets,
  AssetFormValues,
  AssetPatchBody,
  BatchBody,
  CollectionCreateBody,
  CollectionNode,
  CollectionUpdateBody,
  LibraryFilters,
  ReviewBody,
  TagItem,
} from "./types";

const ASSETS = `${MEDIA_BASE}/assets`;
const COLLECTIONS = `${MEDIA_BASE}/collections`;

/** Chaves do React Query do acervo; quem consome acrescenta os filtros no fim. */
export const libraryKeys = {
  all: ["media", "library"] as const,
  list: ["media", "library", "list"] as const,
  facets: ["media", "library", "facets"] as const,
  collections: ["media", "library", "collections"] as const,
  tags: ["media", "library", "tags"] as const,
  /** Um arquivo (detalhe); acrescente o id. */
  asset: ["media", "library", "asset"] as const,
};

/** A API recusou porque o arquivo mudou ou não está como a ação pede (409). */
export function isConflict(err: unknown): err is AxiosError {
  return axios.isAxiosError(err) && err.response?.status === 409;
}

/** Frases padrão do Nest, em inglês, quando a API não diz o motivo: ficam com a tradução geral. */
const NEST_DEFAULTS = new Set(["Forbidden", "Forbidden resource", "Conflict"]);

/**
 * Mensagem de erro para mostrar. No 409 e no 403 vai a frase da própria API quando ela manda uma: o
 * tradutor geral troca a frase sem acento ("O arquivo foi alterado por outra pessoa…") pela de dados
 * inválidos e a do 403 ("Arquivo restrito à coordenação.") pela de permissão genérica.
 */
export function libraryErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err) && (err.response?.status === 409 || err.response?.status === 403)) {
    const message = (err.response.data as { message?: unknown } | undefined)?.message;
    if (typeof message === "string" && message.trim() && !NEST_DEFAULTS.has(message)) return message;
  }
  return getApiErrorMessage(err);
}

/**
 * `retry` do React Query: tenta de novo (até 3 vezes, como o padrão) só falha de rede ou do servidor;
 * 4xx (403 restrito, 404, 409) não muda repetindo.
 */
export function retryUnlessClientError(failures: number, err: unknown): boolean {
  const status = axios.isAxiosError(err) ? err.response?.status : undefined;
  return failures < 3 && !(status !== undefined && status >= 400 && status < 500);
}

/**
 * Para o `onSubmit` dos formulários do acervo: o 400 segue como veio (o formulário põe cada mensagem
 * no seu campo); os demais erros viram a mensagem de `libraryErrorMessage`.
 */
export async function withLibraryError<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 400) throw err;
    throw new Error(libraryErrorMessage(err));
  }
}

export const libraryApi = {
  list: async (filters: LibraryFilters, page: number): Promise<Paged<MediaAsset>> =>
    (await api.get(ASSETS, { params: toListParams(filters, page) })).data,
  facets: async (filters: LibraryFilters): Promise<AssetFacets> =>
    (await api.get(`${ASSETS}/facets`, { params: toFacetParams(filters) })).data,
  update: async (id: string, body: AssetPatchBody): Promise<MediaAsset> => (await api.patch(`${ASSETS}/${id}`, body)).data,
  /** Substitui a lista; cria as etiquetas que não existem. */
  setTags: async (id: string, names: string[]): Promise<MediaAsset> => (await api.put(`${ASSETS}/${id}/tags`, { names })).data,
  /** Tudo ou nada, até 200 arquivos. */
  batch: async (body: BatchBody): Promise<{ updated: number }> => (await api.post(`${ASSETS}/batch`, body)).data,
  review: async (id: string, body: ReviewBody): Promise<MediaAsset> => (await api.post(`${ASSETS}/${id}/review`, body)).data,
  archive: async (id: string): Promise<MediaAsset> => (await api.post(`${ASSETS}/${id}/archive`)).data,
  restore: async (id: string): Promise<MediaAsset> => (await api.post(`${ASSETS}/${id}/restore`)).data,
  /** Exclusão definitiva (coordenação; só arquivado, recusado ou com falha). */
  remove: async (id: string): Promise<void> => {
    await api.delete(`${ASSETS}/${id}`);
  },
  /** Link de 5 minutos para baixar. */
  download: async (id: string, variant: "original" | "web" = "original"): Promise<{ url: string; fileName: string; expiresAt: string }> =>
    (await api.get(`${ASSETS}/${id}/download`, { params: { variant } })).data,
  /** Só vídeo e áudio: link de 1 hora para tocar no navegador. */
  play: async (id: string): Promise<{ url: string; expiresAt: string }> => (await api.get(`${ASSETS}/${id}/play`)).data,

  /** Árvore inteira, com "Marca" no topo. */
  collections: async (): Promise<CollectionNode[]> => (await api.get(COLLECTIONS)).data,
  createCollection: async (body: CollectionCreateBody): Promise<CollectionNode> => (await api.post(COLLECTIONS, body)).data,
  updateCollection: async (id: string, body: CollectionUpdateBody): Promise<CollectionNode> =>
    (await api.patch(`${COLLECTIONS}/${id}`, body)).data,
  /** Só `MANUAL` e vazia; senão 409 com o motivo. */
  removeCollection: async (id: string): Promise<void> => {
    await api.delete(`${COLLECTIONS}/${id}`);
  },

  /** Até 50, as mais usadas primeiro. */
  tags: async (q?: string): Promise<TagItem[]> =>
    (await api.get(`${MEDIA_BASE}/tags`, { params: q?.trim() ? { q: q.trim() } : undefined })).data,
};

const textOrNull = (v: string) => v.trim() || null;
const idOrNull = (v: string) => v || null;

/** Corpo do `PATCH /assets/:id`, campo a campo: chave `undefined` não entra; texto vazio vira `null`. */
export function toAssetPatchBody(values: AssetFormValues): AssetPatchBody {
  const body: AssetPatchBody = {};
  if (values.title !== undefined) body.title = values.title.trim();
  if (values.description !== undefined) body.description = textOrNull(values.description);
  if (values.kind !== undefined) body.kind = values.kind;
  if (values.usage !== undefined) body.usage = values.usage;
  if (values.collectionId !== undefined) body.collectionId = idOrNull(values.collectionId);
  if (values.ministryId !== undefined) body.ministryId = idOrNull(values.ministryId);
  if (values.eventId !== undefined) body.eventId = idOrNull(values.eventId);
  if (values.creditName !== undefined) body.creditName = textOrNull(values.creditName);
  if (values.capturedAt !== undefined) body.capturedAt = idOrNull(values.capturedAt);
  return body;
}
