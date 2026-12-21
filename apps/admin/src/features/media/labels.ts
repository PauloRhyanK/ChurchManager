import type { StatusMap } from "@/components/kit";
import type { MediaAssetKind, MediaAssetStatus, MediaAssetUsage } from "./types";

export const MEDIA_KIND_LABELS: Record<MediaAssetKind, string> = {
  PHOTO: "Foto",
  VIDEO: "Vídeo",
  ARTWORK: "Peça",
  BRAND: "Logo e marca",
  DOCUMENT: "Documento",
  AUDIO: "Áudio",
};

export const MEDIA_USAGE_LABELS: Record<MediaAssetUsage, string> = {
  PUBLISHABLE: "Pode publicar",
  INTERNAL: "Só interno",
  RESTRICTED: "Restrito",
};

export const MEDIA_STATUS: StatusMap<MediaAssetStatus> = {
  UPLOADING: { label: "Enviando", tone: "info" },
  PROCESSING: { label: "Processando", tone: "info" },
  IN_REVIEW: { label: "Em moderação", tone: "warning" },
  ACTIVE: { label: "Ativo", tone: "success" },
  REJECTED: { label: "Recusado", tone: "neutral" },
  FAILED: { label: "Falhou", tone: "danger" },
};
