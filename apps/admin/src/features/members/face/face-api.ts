import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/members";
const MULTIPART = { headers: { "Content-Type": "multipart/form-data" } };

export interface FaceStatus {
  adult: boolean;
  hasBirthDate: boolean;
  storageConfigured: boolean;
  enrolled: boolean;
  enrolledAt?: string;
  enrolledBy?: string | null;
  sampleCount?: number;
  modelName?: string;
  modelVersion?: string;
  samples?: { id: string; createdAt: string; quality: number | null; url: string | null }[];
}

export interface IdentifyResult {
  threshold: number;
  matched: boolean;
  candidates: { memberId: string; fullName: string; score: number }[];
  profilesCompared: number;
  tookMs: number;
}

export interface FaceSampleInput {
  blob: Blob;
  embedding: number[];
  quality: number;
}

export const faceKeys = {
  status: (id: string) => ["members", "face", id] as const,
};

export const faceApi = {
  status: async (id: string): Promise<FaceStatus> => (await api.get(`${BASE}/${id}/face`)).data,

  grantConsent: async (id: string, body: { method: string; grantedAt: string | null; file: File | null }) => {
    const form = new FormData();
    form.append("method", body.method);
    if (body.grantedAt) form.append("grantedAt", body.grantedAt);
    if (body.file) form.append("file", body.file);
    return (await api.post(`${BASE}/${id}/face/consent`, form, MULTIPART)).data;
  },

  enroll: async (id: string, model: { name: string; version: string }, samples: FaceSampleInput[]): Promise<FaceStatus> => {
    const form = new FormData();
    form.append("modelName", model.name);
    form.append("modelVersion", model.version);
    form.append("embeddings", JSON.stringify(samples.map((s) => s.embedding)));
    form.append("qualities", JSON.stringify(samples.map((s) => s.quality)));
    samples.forEach((s, i) => form.append("samples", s.blob, `amostra-${i + 1}.jpg`));
    return (await api.post(`${BASE}/${id}/face`, form, { ...MULTIPART, timeout: 60000 })).data;
  },

  remove: async (id: string) => (await api.delete(`${BASE}/${id}/face`)).data,

  identify: async (embedding: number[], threshold?: number): Promise<IdentifyResult> =>
    (await api.post(`${BASE}/face/identify`, threshold === undefined ? { embedding } : { embedding, threshold })).data,
};
