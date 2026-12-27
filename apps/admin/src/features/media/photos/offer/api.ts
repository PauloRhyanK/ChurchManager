import type { Paged } from "@/components/kit";
import { api } from "@/lib/api";
import { MEDIA_BASE } from "../../api";
import type { FaceEnrollment } from "../faces/types";
import type { Album } from "../types";
import type { AlbumOfferSummary, PackageRow } from "./types";

const album = (id: string) => `${MEDIA_BASE}/albums/${id}`;
const pkg = (albumId: string, id: string) => `${album(albumId)}/packages/${id}`;
const ENROLLMENTS = `${MEDIA_BASE}/face-enrollments`;

export const offerApi = {
  /** Avisa as pessoas por e-mail. Não tem volta. */
  publish: async (albumId: string): Promise<Album> => (await api.post(`${album(albumId)}/publish`, { confirm: true })).data,
  setFree: async (albumId: string, free: boolean): Promise<Album> => (await api.post(`${album(albumId)}/free`, { free })).data,
  summary: async (albumId: string): Promise<AlbumOfferSummary> => (await api.get(`${album(albumId)}/offer`)).data,
  packages: async (albumId: string, params: object): Promise<Paged<PackageRow>> => (await api.get(`${album(albumId)}/packages`, { params })).data,
  courtesy: async (albumId: string, packageId: string, note: string): Promise<PackageRow> =>
    (await api.post(`${pkg(albumId, packageId)}/release`, { note: note.trim() })).data,
  /** No máximo um por dia. */
  resendNotice: async (albumId: string, packageId: string): Promise<{ queued: true }> =>
    (await api.post(`${pkg(albumId, packageId)}/resend-notice`)).data,

  /** O próximo cadastro a conferir; `total` diz quantos faltam. */
  pendingEnrollments: async (): Promise<Paged<FaceEnrollment>> =>
    (await api.get(ENROLLMENTS, { params: { status: "PENDING_REVIEW", limit: 1 } })).data,
  approveEnrollment: async (id: string): Promise<FaceEnrollment> => (await api.post(`${ENROLLMENTS}/${id}/approve`)).data,
  rejectEnrollment: async (id: string, reason: string): Promise<FaceEnrollment> =>
    (await api.post(`${ENROLLMENTS}/${id}/reject`, { reason: reason.trim() })).data,
};
