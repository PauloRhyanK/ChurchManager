import axios from "axios";
import { api } from "@/lib/api";
import { mediaPublicBase } from "../../api";
import type { MediaAssetStatus, MediaAssetStatusItem } from "../../types";
import { createTransport, type MediaUploadTransport } from "../../upload/upload-client";
import { apiStatus } from "../api";

/** `GET` da página: o que a pessoa vê antes de mandar. */
export interface UploadPageData {
  church: { name: string; logoUrl: string | null };
  title: string;
  message: string | null;
  consentText: string;
  acceptVideo: boolean;
  /** Máximo de arquivos por envio. */
  maxFiles: number;
  limits: { imageBytes: number; videoBytes: number };
  expiresAt: string | null;
}

export interface BatchStatus {
  files: { assetId: string; status: MediaAssetStatus; processingError: string | null }[];
  /** Quantos arquivos ainda cabem neste envio. */
  remaining: number;
  /** Instante (ms) em que a leitura foi pedida: a mesma resposta é usada por alguns segundos. */
  readAt?: number;
}

/** Rota-base pública de um link; o token vai no caminho e o `batchToken` só no corpo. */
export function publicUploadBase(slug: string, token: string): string {
  return `${mediaPublicBase(encodeURIComponent(slug))}/upload-links/${encodeURIComponent(token)}`;
}

export async function fetchUploadPage(slug: string, token: string): Promise<UploadPageData> {
  return (await api.get(publicUploadBase(slug, token))).data;
}

export async function createBatch(
  slug: string,
  token: string,
  input: { name: string; contact: string; accepted: boolean; website: string },
): Promise<{ batchToken: string; remaining: number }> {
  const body = {
    name: input.name.trim(),
    contact: input.contact.trim() || null,
    accepted: input.accepted,
    website: input.website,
  };
  return (await api.post(`${publicUploadBase(slug, token)}/batches`, body)).data;
}

export async function batchStatus(slug: string, token: string, batchToken: string): Promise<BatchStatus> {
  const readAt = Date.now();
  const { data } = await api.post(`${publicUploadBase(slug, token)}/batches/status`, { batchToken });
  return { ...data, readAt };
}

export async function finishBatch(slug: string, token: string, batchToken: string): Promise<{ received: number }> {
  return (await api.post(`${publicUploadBase(slug, token)}/batches/finish`, { batchToken })).data;
}

/** A sessão não vale mais: recusada (403), lote apagado (404) ou já concluído (409). */
export function isSessionEnded(err: unknown): boolean {
  return [403, 404, 409].includes(apiStatus(err) ?? 0);
}

export interface LinkTransportHooks {
  /** Situação do lote (a tela divide a mesma consulta com a contagem). */
  status: () => Promise<BatchStatus>;
  /** O link venceu ou foi revogado. */
  onClosed: () => void;
  /** A sessão terminou: volta ao começo. */
  onEnded: () => void;
  /** Envio simples aberto (não dá para retomar) e o seu fim. */
  onOpened: (assetId: string) => void;
  onFinished: (assetId: string) => void;
}

/** O transporte padrão do envio, com as duas rotas que mudam aqui e o fim do link ou da sessão. */
export function linkTransport(slug: string, token: string, batchToken: string, hooks: LinkTransportHooks): MediaUploadTransport {
  const base = publicUploadBase(slug, token);
  const inner = createTransport(base, { batchToken });
  const completedAt = new Map<string, number>();

  async function guard<T>(run: () => Promise<T>, endsSession = (err: unknown) => apiStatus(err) === 403): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (apiStatus(err) === 410) hooks.onClosed();
      else if (endsSession(err)) hooks.onEnded();
      throw err;
    }
  }

  return {
    begin: (body) =>
      guard(async () => {
        try {
          const begin = await inner.begin(body);
          if (begin.mode === "single") hooks.onOpened(begin.assetId);
          return begin;
        } catch (err) {
          throw queueFull(err) ?? err;
        }
      }, isSessionEnded),
    parts: (assetId, numbers) => guard(() => inner.parts(assetId, numbers)),
    // 409 aqui é só deste arquivo (ainda não chegou ao storage).
    complete: async (assetId, parts) => {
      await guard(() => inner.complete(assetId, parts));
      completedAt.set(assetId, Date.now());
      hooks.onFinished(assetId);
    },
    poster: (assetId, blob) => inner.poster(assetId, blob),
    cancel: async (assetId) => {
      await api.post(`${base}/uploads/${encodeURIComponent(assetId)}/cancel`, { batchToken });
      hooks.onFinished(assetId);
    },
    status: async (assetIds): Promise<MediaAssetStatusItem[]> => {
      const { files, readAt = 0 } = await guard(hooks.status, isSessionEnded);
      const listed = new Set(files.map((f) => f.assetId));
      // Concluído depois desta leitura: ainda não consta, mas chegou. Fora da lista, a fila o daria como falha.
      const recent = assetIds.filter((id) => !listed.has(id) && (completedAt.get(id) ?? -1) >= readAt);
      return [
        ...files.map((f) => ({ id: f.assetId, status: f.status, thumbUrl: null, processingError: f.processingError })),
        ...recent.map((id) => ({ id, status: "PROCESSING" as const, thumbUrl: null, processingError: null })),
      ];
    },
  };
}

/**
 * 429 com frase da API é a fila cheia da igreja: repetir em segundos não adianta, então vira erro
 * comum, com a frase. O 429 do limite por IP vem com o texto padrão em inglês e segue para repetir.
 */
function queueFull(err: unknown): Error | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 429) return null;
  const message = (err.response.data as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message && !/^(ThrottlerException|Too Many)/i.test(message) ? new Error(message) : null;
}
