import axios from "axios";
import type { Paged } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import { libraryErrorMessage } from "../library/api";
import type {
  Album,
  AlbumExclusion,
  AlbumPhoto,
  AlbumPhotoAction,
  AlbumPhotoView,
  AlbumSource,
  AlbumTransition,
  PhotoSettings,
  WatermarkValues,
} from "./types";

const ALBUMS = `${MEDIA_BASE}/albums`;
const SETTINGS = `${MEDIA_BASE}/settings/photos`;

/** Rota-base do `useMediaUpload` para um álbum (o transporte acrescenta `/uploads`). */
export const albumUploadBase = (id: string): string => `${ALBUMS}/${id}`;

type CreateAlbumBody = { worshipServiceId: string } | { eventId: string } | { title: string; date: string };
type BatchBody = { ids: string[]; action: AlbumPhotoAction; reason?: AlbumExclusion };

export function toCreateAlbumBody(source: AlbumSource | { title: string; date: string }): CreateAlbumBody {
  if ("type" in source) return source.type === "EVENT" ? { eventId: source.id } : { worshipServiceId: source.id };
  return { title: source.title.trim(), date: source.date };
}

/** O motivo só acompanha "tirar da oferta": em outra ação a API o recusa. */
export function toBatchBody(ids: string[], action: AlbumPhotoAction, reason?: AlbumExclusion): BatchBody {
  return action === "EXCLUDE" ? { ids, action, reason } : { ids, action };
}

function toWatermarkBody(s: WatermarkValues): WatermarkValues {
  return {
    watermarkText: s.watermarkText?.trim() || null,
    watermarkAssetId: s.watermarkAssetId || null,
    watermarkOpacity: s.watermarkOpacity,
  };
}

export function toPhotoSettingsBody(s: PhotoSettings): PhotoSettings {
  return {
    ...toWatermarkBody(s),
    offerDays: s.offerDays,
    notifyEmails: s.notifyEmails.map((e) => e.trim()).filter(Boolean),
    contributionText: s.contributionText?.trim() || null,
    lastDaysNotice: s.lastDaysNotice,
  };
}

/** 409 `ALBUM_EXISTS`: o culto já tem álbum, e a resposta diz qual. */
export function existingAlbumId(err: unknown): string | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 409) return null;
  const data = err.response.data as { code?: string; album?: { id?: string } } | undefined;
  return data?.code === "ALBUM_EXISTS" ? (data.album?.id ?? null) : null;
}

/** Como a do acervo, e também com a frase da API no 404 (seleção velha) e no 422 (logo que não serve). */
export function photosErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err) && (err.response?.status === 404 || err.response?.status === 422)) {
    const message = (err.response.data as { message?: unknown } | undefined)?.message;
    if (typeof message === "string" && !/^(Not Found|Cannot |Unprocessable)/.test(message)) return message;
  }
  return libraryErrorMessage(err);
}

export const photosApi = {
  list: async (params: object): Promise<Paged<Album>> => (await api.get(ALBUMS, { params })).data,
  /** Cultos e eventos recentes (14 dias atrás a 7 à frente). */
  sources: async (): Promise<AlbumSource[]> => (await api.get(`${ALBUMS}/sources`)).data,
  create: async (source: AlbumSource | { title: string; date: string }): Promise<Album> =>
    (await api.post(ALBUMS, toCreateAlbumBody(source))).data,
  get: async (id: string): Promise<Album> => (await api.get(`${ALBUMS}/${id}`)).data,
  update: async (id: string, body: { title?: string; date?: string; coverPhotoId?: string | null }): Promise<Album> =>
    (await api.patch(`${ALBUMS}/${id}`, body)).data,
  /** Só álbum vazio. */
  remove: async (id: string): Promise<void> => {
    await api.delete(`${ALBUMS}/${id}`);
  },
  transition: async (id: string, action: AlbumTransition): Promise<Album> => (await api.post(`${ALBUMS}/${id}/${action}`)).data,
  /** Apaga tudo o que não é destaque. Não tem volta. */
  close: async (id: string): Promise<Album> => (await api.post(`${ALBUMS}/${id}/close`, { confirm: true })).data,
  rewatermark: async (id: string): Promise<{ queued: number }> => (await api.post(`${ALBUMS}/${id}/rewatermark`)).data,
  photos: async (
    albumId: string,
    params: { view?: AlbumPhotoView; uploadedById?: string; page?: number; limit?: number },
  ): Promise<Paged<AlbumPhoto>> => (await api.get(`${ALBUMS}/${albumId}/photos`, { params })).data,
  /** Tudo ou nada, até 200 fotos. */
  batch: async (
    albumId: string,
    ids: string[],
    action: AlbumPhotoAction,
    reason?: AlbumExclusion,
  ): Promise<{ updated: number }> => (await api.post(`${ALBUMS}/${albumId}/photos/batch`, toBatchBody(ids, action, reason))).data,
  reprocess: async (albumId: string, photoId: string): Promise<AlbumPhoto> =>
    (await api.post(`${ALBUMS}/${albumId}/photos/${photoId}/reprocess`)).data,
  settings: async (): Promise<PhotoSettings> => (await api.get(SETTINGS)).data,
  saveSettings: async (s: PhotoSettings): Promise<PhotoSettings> => (await api.put(SETTINGS, toPhotoSettingsBody(s))).data,
  /** Imagem de exemplo com a marca do formulário, sem gravar. */
  previewWatermark: async (s: WatermarkValues): Promise<{ dataUrl: string }> =>
    (await api.post(`${SETTINGS}/preview`, toWatermarkBody(s))).data,
};
