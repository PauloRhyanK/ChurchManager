import type { StatusMap } from "@/components/kit";
import type { MediaUploadItem } from "./upload-client";

/** Situação de um arquivo na fila de envio, para o `StatusBadge`. */
export const UPLOAD_STATES: StatusMap<MediaUploadItem["state"]> = {
  queued: { label: "Na fila", tone: "neutral" },
  uploading: { label: "Enviando", tone: "info" },
  paused: { label: "Pausado", tone: "warning" },
  processing: { label: "Processando", tone: "info" },
  done: { label: "Pronto", tone: "success" },
  failed: { label: "Falhou", tone: "danger" },
  canceled: { label: "Cancelado", tone: "neutral" },
};
