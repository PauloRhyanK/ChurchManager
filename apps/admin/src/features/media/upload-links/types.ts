/** Espelho do contrato dos links de envio e dos Recebidos (`apps/api/src/modules/media/upload-links`). */
import type { MediaAssetUsage } from "../types";

export type UploadLinkState = "ACTIVE" | "EXPIRED" | "REVOKED";

export interface UploadLink {
  id: string;
  title: string;
  message: string | null;
  collection: { id: string; name: string };
  consentText: string;
  acceptVideo: boolean;
  maxFilesPerSender: number;
  expiresAt: string | null;
  revokedAt: string | null;
  state: UploadLinkState;
  notifyEmails: string[];
  url: string;
  counts: { batches: number; files: number; inReview: number };
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

/** Um lote: o que uma pessoa mandou de uma vez por um link. */
export interface UploadBatch {
  id: string;
  link: { id: string; title: string };
  collection: { id: string; name: string };
  senderName: string;
  /** `null` para quem não é da coordenação (ou quando a pessoa não informou). */
  senderContact: string | null;
  consentAt: string;
  createdAt: string;
  finishedAt: string | null;
  counts: { uploading: number; processing: number; inReview: number; approved: number; rejected: number; failed: number };
  thumbs: string[];
}

export interface UploadBatchDetail extends UploadBatch {
  /** Texto que a pessoa aceitou, como estava no dia. */
  consentText: string;
}

export interface UploadLinkForm {
  collectionId: string;
  title: string;
  message: string;
  consentText: string;
  acceptVideo: boolean;
  maxFilesPerSender: number;
  /** `AAAA-MM-DD` ou `""` (sem validade). */
  expiresOn: string;
  notifyEmails: string[];
}

export type BatchDecision = "APPROVE" | "REJECT";

/** Texto vazio e lista vazia = não mexer. */
export interface BatchReviewForm {
  decision: BatchDecision;
  collectionId: string;
  usage: MediaAssetUsage | "";
  tagNames: string[];
  reason: string;
}
