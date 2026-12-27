import axios from "axios";
import { api, getApiErrorMessage } from "@/lib/api";
import type { BriefingBody, BriefingConfig, BriefingResult, TrackingView } from "../requests/types";

/**
 * Chamadas públicas da Mídia (sem login). O token do acompanhamento vai só no caminho; o
 * `formToken` vai só no corpo (feito pelo formulário e por `uploadBriefingAttachment`).
 */
export function publicMediaApi(slug: string) {
  const base = `/public/tenants/${encodeURIComponent(slug)}/media`;
  const request = (token: string) => `${base}/requests/${encodeURIComponent(token)}`;
  return {
    uploadBase: `${base}/briefing/uploads`,
    briefing: async (): Promise<BriefingConfig> => (await api.get(`${base}/briefing`)).data,
    submitBriefing: async (body: BriefingBody): Promise<BriefingResult> => (await api.post(`${base}/briefing`, body)).data,
    tracking: async (token: string): Promise<TrackingView> => (await api.get(request(token))).data,
    sendMessage: async (token: string, body: string): Promise<TrackingView> =>
      (await api.post(`${request(token)}/messages`, { body })).data,
    cancel: async (token: string): Promise<TrackingView> => (await api.post(`${request(token)}/cancel`)).data,
  };
}

export type PublicMediaApi = ReturnType<typeof publicMediaApi>;

/** Status em que a API manda uma frase pronta em pt-BR em `message`. */
const SENTENCE_STATUSES = new Set([404, 409, 410, 422, 429]);

/** Textos padrão em inglês do Nest e do throttler (não são frases da API): caem no texto genérico em pt-BR. */
const ENGLISH_DEFAULT = /^(ThrottlerException|Too Many Requests|Not Found|Conflict|Gone|Unprocessable Entity)\b/i;

export function apiStatus(err: unknown): number | null {
  return axios.isAxiosError(err) ? (err.response?.status ?? null) : null;
}

/**
 * Mensagem para a pessoa. Em 404, 409, 410, 422 e 429 usa a frase do servidor (o
 * `getApiErrorMessage` troca todo 429 por um texto genérico); no resto, o texto padrão.
 */
export function publicErrorMessage(err: unknown): string {
  const status = apiStatus(err);
  if (status !== null && SENTENCE_STATUSES.has(status) && axios.isAxiosError(err)) {
    const message = (err.response?.data as { message?: unknown } | undefined)?.message;
    const sentence = Array.isArray(message) ? message.find((m) => typeof m === "string") : message;
    if (typeof sentence === "string" && sentence.trim() !== "" && !ENGLISH_DEFAULT.test(sentence.trim())) return sentence;
  }
  return getApiErrorMessage(err);
}
