/** Espelho do contrato da API (`apps/api/src/modules/media`). Datas em ISO; `sizeBytes` é número. */

export type MediaAssetKind = "PHOTO" | "VIDEO" | "ARTWORK" | "BRAND" | "DOCUMENT" | "AUDIO";
export type MediaAssetStatus = "UPLOADING" | "PROCESSING" | "IN_REVIEW" | "ACTIVE" | "REJECTED" | "FAILED";
export type MediaAssetUsage = "PUBLISHABLE" | "INTERNAL" | "RESTRICTED";
export type MediaAssetSource = "TEAM" | "UPLOAD_LINK" | "REQUEST" | "TASK" | "ALBUM";

/** Igual ao `MediaAssetDto` da API: nunca traz chave de storage. */
export interface MediaAsset {
  id: string;
  kind: MediaAssetKind;
  status: MediaAssetStatus;
  usage: MediaAssetUsage;
  source: MediaAssetSource;
  title: string;
  description: string | null;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  capturedAt: string | null;
  cameraModel: string | null;
  collection: { id: string; name: string } | null;
  tags: { id: string; name: string }[];
  ministryId: string | null;
  eventId: string | null;
  worshipServiceId: string | null;
  creditName: string | null;
  /** Só vem para a coordenação (`MEDIA_ADMIN`); `null` para os demais. */
  creditContact: string | null;
  uploadedBy: { id: string; name: string } | null;
  /** URLs assinadas de 1 hora; `null` sem a variante. */
  urls: { thumb: string | null; web: string | null };
  processingError: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface MediaAssetStatusItem {
  id: string;
  status: MediaAssetStatus;
  thumbUrl: string | null;
  processingError: string | null;
}

export type MediaUploadBegin =
  | { assetId: string; mode: "single"; uploadUrl: string; expiresAt: string }
  | { assetId: string; mode: "multipart"; partSizeBytes: number; partCount: number; expiresAt: string };

export type MediaUploadPart = { number: number; etag: string };

export type MediaUploadParts = { urls: { number: number; url: string }[]; uploaded: MediaUploadPart[] };

export interface MediaJobsSummary {
  queued: number;
  running: number;
  failedLast24h: number;
  oldestQueuedAt: string | null;
}
