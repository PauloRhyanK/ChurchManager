import type { Paged } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import { libraryKeys } from "../library/api";
import type { BatchReviewForm, UploadBatch, UploadBatchDetail, UploadLink, UploadLinkForm } from "./types";

const LINKS = `${MEDIA_BASE}/upload-links`;
const BATCHES = `${MEDIA_BASE}/upload-batches`;

/** Dentro das chaves do acervo: aprovar ou recusar por lá também atualiza as contagens daqui. */
export const uploadLinkKeys = {
  links: [...libraryKeys.all, "upload-links"] as const,
  batches: [...libraryKeys.all, "upload-batches"] as const,
  inReview: [...libraryKeys.all, "upload-in-review"] as const,
  /** Fora do acervo: não mudam com a moderação. */
  defaults: ["media", "upload-link-defaults"] as const,
  qr: ["media", "upload-link-qr"] as const,
  church: ["media", "upload-link-church"] as const,
};

/** Fim do dia em Brasília (UTC−3 o ano todo), em ISO UTC. */
export function endOfDayBrasilia(date: string): string {
  return new Date(`${date}T23:59:59-03:00`).toISOString();
}

/** Corpo do `POST`/`PATCH` montado campo a campo; a coleção só vai ao criar (não muda depois). */
export function toUploadLinkBody(form: UploadLinkForm, mode: "create" | "update"): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: form.title.trim(),
    message: form.message.trim() || null,
    consentText: form.consentText.trim(),
    acceptVideo: form.acceptVideo,
    maxFilesPerSender: form.maxFilesPerSender,
    expiresAt: form.expiresOn ? endOfDayBrasilia(form.expiresOn) : null,
    notifyEmails: form.notifyEmails,
  };
  if (mode === "create") body.collectionId = form.collectionId;
  return body;
}

/** Corpo de `POST /upload-batches/:id/review`: só o que foi preenchido; recusar leva só o motivo. */
export function toBatchReviewBody(form: BatchReviewForm): Record<string, unknown> {
  if (form.decision === "REJECT") return { decision: "REJECT", reason: form.reason.trim() };
  const body: Record<string, unknown> = { decision: "APPROVE" };
  if (form.collectionId) body.collectionId = form.collectionId;
  if (form.usage) body.usage = form.usage;
  if (form.tagNames.length) body.tagNames = form.tagNames;
  return body;
}

/** Igreja e token de `…/p/:slug/enviar/:token` (o painel não recebe os dois separados). */
export function parseLinkUrl(url: string): { slug: string; token: string } | null {
  const match = /\/p\/([^/]+)\/enviar\/([^/?#]+)$/.exec(url);
  return match ? { slug: decodeURIComponent(match[1]), token: decodeURIComponent(match[2]) } : null;
}

export const uploadLinksApi = {
  list: async (params: Record<string, unknown>): Promise<Paged<UploadLink>> => (await api.get(LINKS, { params })).data,
  /** Texto padrão do aceite e e-mail de quem está criando. */
  defaults: async (): Promise<{ consentText: string; notifyEmails: string[] }> => (await api.get(`${LINKS}/defaults`)).data,
  create: async (form: UploadLinkForm): Promise<UploadLink> => (await api.post(LINKS, toUploadLinkBody(form, "create"))).data,
  get: async (id: string): Promise<UploadLink> => (await api.get(`${LINKS}/${id}`)).data,
  update: async (id: string, form: UploadLinkForm): Promise<UploadLink> =>
    (await api.patch(`${LINKS}/${id}`, toUploadLinkBody(form, "update"))).data,
  revoke: async (id: string): Promise<UploadLink> => (await api.post(`${LINKS}/${id}/revoke`)).data,
  reactivate: async (id: string): Promise<UploadLink> => (await api.post(`${LINKS}/${id}/reactivate`)).data,
  /** Só link sem nenhum lote; senão 409. */
  remove: async (id: string): Promise<void> => {
    await api.delete(`${LINKS}/${id}`);
  },
  qr: async (id: string): Promise<{ svg: string; pngDataUrl: string }> => (await api.get(`${LINKS}/${id}/qr`)).data,

  /** Arquivos em moderação que chegaram por link (contagem da aba). */
  inReviewCount: async (): Promise<number> =>
    (await api.get(`${MEDIA_BASE}/assets`, { params: { status: "IN_REVIEW", source: "UPLOAD_LINK", limit: 1 } })).data.total,

  batches: async (params: Record<string, unknown>): Promise<Paged<UploadBatch>> => (await api.get(BATCHES, { params })).data,
  batch: async (id: string): Promise<UploadBatchDetail> => (await api.get(`${BATCHES}/${id}`)).data,
  reviewBatch: async (id: string, form: BatchReviewForm): Promise<{ updated: number }> =>
    (await api.post(`${BATCHES}/${id}/review`, toBatchReviewBody(form))).data,
  /** Apaga os arquivos do lote e os dados de quem enviou; 409 traz os arquivos em uso. */
  removeBatch: async (id: string): Promise<{ deleted: number }> => (await api.delete(`${BATCHES}/${id}`)).data,
};
