import type { MediaAsset } from "../types";
import type { RecognitionStatus } from "./faces/types";

export type AlbumStatus = "OPEN" | "CURATION" | "READY" | "PUBLISHED" | "CLOSED";
export type AlbumDisplayState =
  | "WAITING_UPLOAD"
  | "PROCESSING"
  | "RECEIVING"
  | "CURATION"
  | "READY"
  | "RECOGNIZING"
  | "PUBLISHED"
  | "OVERDUE"
  | "CLOSING"
  | "CLOSED";
export type AlbumExclusion = "QUALITY" | "DUPLICATE" | "MINOR" | "SENSITIVE" | "OTHER";
export type AlbumPhotoAction = "HIGHLIGHT" | "UNHIGHLIGHT" | "EXCLUDE" | "RESTORE" | "DELETE";
export type AlbumPhotoView = "all" | "offered" | "excluded" | "highlights" | "processing" | "failed" | "autoExcluded" | "withPeople" | "removalRequested";
export type AlbumTransition = "close-uploads" | "reopen-uploads" | "finish-curation" | "reopen-curation";

export interface AlbumCounts {
  photos: number;
  uploading: number;
  processing: number;
  failed: number;
  highlights: number;
  excluded: number;
}

export interface Album {
  id: string;
  title: string;
  /** `AAAA-MM-DD`. */
  date: string;
  source: { type: "WORSHIP_SERVICE" | "EVENT"; id: string } | null;
  status: AlbumStatus;
  displayState: AlbumDisplayState;
  coverUrl: string | null;
  counts: AlbumCounts;
  /** Só na leitura de um álbum; a lista não traz. */
  photographers?: { id: string | null; name: string; photos: number }[];
  uploadsClosedAt: string | null;
  readyAt: string | null;
  closesAt: string | null;
  closedAt: string | null;
  closeStats: { photos: number; highlights: number; excluded: number; deleted: number } | null;
  /** Resumo; `null` = nunca foi reconhecido. */
  recognition: { status: RecognitionStatus; people: number; pending: number } | null;
  /** Sem custo: os pacotes nascem liberados. */
  freeRelease: boolean;
  /** `null` = nunca foi publicado. */
  offer: { packages: number; viewed: number; released: number; removalRequests: number } | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  permissions: {
    canUpload: boolean;
    /** Escolher destaques. */
    canCurate: boolean;
    /** Tirar da oferta e devolver. */
    canExclude: boolean;
    canDeletePhotos: boolean;
    /** Decidir pedidos de retirada, também com o álbum encerrado. */
    canSettleRemovals: boolean;
    canPublish: boolean;
    canClose: boolean;
  };
}

export interface AlbumPhoto {
  id: string;
  highlight: boolean;
  /** Fora da oferta ao membro. */
  excluded: boolean;
  excludeReason: AlbumExclusion | null;
  /** Tirada da oferta pelo reconhecimento (criança em destaque). */
  autoExcluded: boolean;
  faces: number;
  /** Pessoas confirmadas na foto. */
  people: number;
  curatedBy: { id: string; name: string } | null;
  curatedAt: string | null;
  /** Pedido feito no site por quem aparece na foto. */
  removalRequest: { at: string; by: string | null; note: string | null } | null;
  /** URL assinada da prévia com marca d'água; `null` enquanto não há. */
  watermarkUrl: string | null;
  asset: MediaAsset;
}

/** Culto ou evento de onde um álbum pode nascer. */
export interface AlbumSource {
  type: "WORSHIP_SERVICE" | "EVENT";
  id: string;
  title: string;
  date: string;
  /** `HH:MM`, se houver. */
  startTime: string | null;
  albumId: string | null;
}

export interface PhotoSettings {
  watermarkText: string | null;
  watermarkAssetId: string | null;
  watermarkOpacity: number;
  offerDays: number;
  notifyEmails: string[];
  /** Para onde vai o valor; `null` = texto padrão. */
  contributionText: string | null;
  lastDaysNotice: number;
}

export type WatermarkValues = Pick<PhotoSettings, "watermarkText" | "watermarkAssetId" | "watermarkOpacity">;

/** Chaves do React Query das fotos do culto. */
export const photoKeys = {
  all: ["media", "photos"] as const,
  albums: ["media", "photos", "albums"] as const,
  sources: ["media", "photos", "sources"] as const,
  album: (id: string) => ["media", "photos", "album", id] as const,
  /** Fotos de um álbum; acrescente a visão. */
  photos: (albumId: string) => ["media", "photos", "album-photos", albumId] as const,
  settings: ["media", "photos", "settings"] as const,
};
