import type { Paged } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../../api";
import type {
  AlbumPerson,
  ConsentMethod,
  FaceEnrollment,
  MatchDecision,
  MatchItem,
  MatchStatus,
  PersonLookupItem,
  PhotoFaces,
  PhotoPerson,
  Recognition,
} from "./types";

const ENROLLMENTS = `${MEDIA_BASE}/face-enrollments`;
const album = (id: string) => `${MEDIA_BASE}/albums/${id}`;

/** Quantas respostas a API aceita por vez. */
export const DECIDE_MAX = 100;

export interface EnrollInput {
  memberId: string;
  method: ConsentMethod;
  /** Só quando a ficha não tem. */
  birthDate?: string;
  file: Blob;
}

export function enrollFormData({ memberId, method, birthDate, file }: EnrollInput): FormData {
  const data = new FormData();
  data.append("memberId", memberId);
  data.append("method", method);
  if (birthDate) data.append("birthDate", birthDate);
  data.append("file", file, "rosto.jpg");
  return data;
}

function photoFormData(file: Blob): FormData {
  const data = new FormData();
  data.append("file", file, "rosto.jpg");
  return data;
}

export const facesApi = {
  engine: async (): Promise<{ engine: string; enabled: boolean }> => (await api.get(`${MEDIA_BASE}/face-engine`)).data,
  term: async (): Promise<{ version: string; text: string }> => (await api.get(`${MEDIA_BASE}/face-term`)).data,
  lookup: async (q: string): Promise<PersonLookupItem[]> => (await api.get(`${MEDIA_BASE}/people/lookup`, { params: { q } })).data.items,
  enrollments: async (params: object): Promise<Paged<FaceEnrollment>> => (await api.get(ENROLLMENTS, { params })).data,
  enroll: async (input: EnrollInput): Promise<FaceEnrollment> => (await api.post(ENROLLMENTS, enrollFormData(input))).data,
  replacePhoto: async (id: string, file: Blob): Promise<FaceEnrollment> =>
    (await api.post(`${ENROLLMENTS}/${id}/photo`, photoFormData(file))).data,
  /** Apaga a foto, o cadastro e as fotos encontradas. Não tem volta. */
  revoke: async (id: string, reason: string): Promise<void> => {
    await api.post(`${ENROLLMENTS}/${id}/revoke`, { reason });
  },

  /** `null` = o álbum nunca foi reconhecido. */
  recognition: async (albumId: string): Promise<Recognition | null> => (await api.get(`${album(albumId)}/recognition`)).data.recognition,
  retry: async (albumId: string): Promise<Recognition> => (await api.post(`${album(albumId)}/recognition/retry`)).data,
  /** Apaga o índice de rostos. Não tem volta. */
  purge: async (albumId: string): Promise<Recognition> => (await api.post(`${album(albumId)}/recognition/purge`, { confirm: true })).data,

  people: async (albumId: string): Promise<AlbumPerson[]> => (await api.get(`${album(albumId)}/people`)).data.items,
  matches: async (
    albumId: string,
    params: { status: MatchStatus; memberId?: string; page?: number; limit?: number },
  ): Promise<Paged<MatchItem>> => (await api.get(`${album(albumId)}/matches`, { params })).data,
  /** Tudo ou nada, até `DECIDE_MAX`. */
  decide: async (albumId: string, ids: string[], decision: MatchDecision): Promise<{ updated: number }> =>
    (await api.post(`${album(albumId)}/matches/decide`, { ids, decision })).data,

  faces: async (albumId: string, photoId: string): Promise<PhotoFaces> => (await api.get(`${album(albumId)}/photos/${photoId}/faces`)).data,
  tag: async (albumId: string, photoId: string, { memberId, faceId }: { memberId: string; faceId?: string }): Promise<PhotoPerson> =>
    (await api.post(`${album(albumId)}/photos/${photoId}/people`, faceId ? { memberId, faceId } : { memberId })).data,
  untag: async (albumId: string, photoId: string, matchId: string): Promise<{ id: string }> =>
    (await api.delete(`${album(albumId)}/photos/${photoId}/people/${matchId}`)).data,
};
