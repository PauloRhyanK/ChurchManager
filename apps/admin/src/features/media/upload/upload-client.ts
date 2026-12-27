import { api } from "@/lib/api";
import type { MediaAssetStatusItem, MediaUploadBegin, MediaUploadPart, MediaUploadParts } from "../types";

/** Um arquivo da fila de envio, como a tela o mostra. `progress` vai de 0 a 100. */
export interface MediaUploadItem {
  localId: string;
  name: string;
  sizeBytes: number;
  state: "queued" | "uploading" | "paused" | "processing" | "done" | "failed" | "canceled";
  progress: number;
  assetId: string | null;
  thumbUrl: string | null;
  error: string | null;
}

/** Corpo de `POST uploads`, montado campo a campo pelo hook (`beginFields` entram no fim). */
export type MediaUploadBeginBody = {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
} & Record<string, string | number | null>;

/** As chamadas à API que o envio faz. O `PUT` ao storage fica fora: vai por `putToStorage`. */
export interface MediaUploadTransport {
  begin(body: MediaUploadBeginBody): Promise<MediaUploadBegin>;
  parts(assetId: string, numbers: number[]): Promise<MediaUploadParts>;
  complete(assetId: string, parts?: MediaUploadPart[]): Promise<void>;
  poster(assetId: string, blob: Blob): Promise<void>;
  cancel(assetId: string): Promise<void>;
  status(assetIds: string[]): Promise<MediaAssetStatusItem[]>;
}

/**
 * Transporte padrão a partir da rota-base (`MEDIA_BASE` no painel). `tokenFields` (ex.: `batchToken`
 * das rotas públicas) vão no corpo das escritas, no formulário do poster e na query das leituras.
 */
export function createTransport(baseUrl: string, tokenFields?: Record<string, string>): MediaUploadTransport {
  const token = tokenFields ?? {};
  const hasToken = Object.keys(token).length > 0;
  return {
    begin: async (body) => (await api.post(`${baseUrl}/uploads`, { ...body, ...token })).data,
    parts: async (assetId, numbers) => (await api.post(`${baseUrl}/uploads/${assetId}/parts`, { numbers, ...token })).data,
    complete: async (assetId, parts) => {
      const body = parts ? { parts: parts.map((p) => ({ number: p.number, etag: p.etag })), ...token } : { ...token };
      await api.post(`${baseUrl}/uploads/${assetId}/complete`, body);
    },
    poster: async (assetId, blob) => {
      const form = new FormData();
      form.append("file", blob, "poster.jpg");
      for (const [key, value] of Object.entries(token)) form.append(key, value);
      await api.post(`${baseUrl}/uploads/${assetId}/poster`, form, { headers: { "Content-Type": "multipart/form-data" } });
    },
    cancel: async (assetId) => {
      await api.delete(`${baseUrl}/uploads/${assetId}`, hasToken ? { data: { ...token } } : undefined);
    },
    status: async (assetIds) =>
      (await api.get(`${baseUrl}/assets/status`, { params: { ids: assetIds.join(","), ...token } })).data,
  };
}

/** Falha do `PUT` com resposta do storage (o arquivo chegou ao servidor, mas foi recusado). */
export class StorageError extends Error {
  constructor(readonly status: number) {
    super(`Envio recusado pelo armazenamento (${status}).`);
    this.name = "StorageError";
  }
}

/**
 * `PUT` direto ao storage com `XMLHttpRequest` próprio: nunca a instância `api`, que levaria o
 * token do painel. Só o `Content-Type` vai como cabeçalho (o CORS do bucket só aceita ele) e o
 * `ETag` da resposta vem `null` quando o navegador não consegue lê-lo.
 */
export function putToStorage(
  url: string,
  body: Blob,
  contentType: string,
  onProgress: (sentBytes: number) => void,
  signal: AbortSignal,
): Promise<{ etag: string | null }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Envio interrompido.", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve({ etag: xhr.getResponseHeader("ETag") });
      else reject(new StorageError(xhr.status));
    };
    xhr.onerror = () => reject(new Error("Falha de rede no envio."));
    xhr.onabort = () => reject(new DOMException("Envio interrompido.", "AbortError"));
    xhr.onloadend = () => signal.removeEventListener("abort", onAbort);
    xhr.send(body);
  });
}
