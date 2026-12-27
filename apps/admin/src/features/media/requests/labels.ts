import type { StatusMap } from "@/components/kit";
import type { MediaChannel, MediaRequestStatus, MediaTaskStatus } from "./types";

export const MEDIA_CHANNEL_LABELS: Record<MediaChannel, string> = {
  INSTAGRAM: "Instagram",
  WHATSAPP: "WhatsApp",
  SCREEN: "Telão",
  SITE: "Site",
  PRINT: "Impresso",
  PULPIT: "Aviso no culto",
  OTHER: "Outro",
};

export const MEDIA_REQUEST_STATUS: StatusMap<MediaRequestStatus> = {
  RECEIVED: { label: "Recebido", tone: "info" },
  NEEDS_INFO: { label: "Aguardando informação", tone: "warning" },
  ACCEPTED: { label: "Aceito", tone: "success" },
  REJECTED: { label: "Recusado", tone: "danger" },
  CANCELED: { label: "Cancelado", tone: "neutral" },
};

export const MEDIA_TASK_STATUS: StatusMap<MediaTaskStatus> = {
  TODO: { label: "A fazer", tone: "neutral" },
  IN_PROGRESS: { label: "Em produção", tone: "info" },
  IN_APPROVAL: { label: "Em aprovação", tone: "warning" },
  CHANGES_REQUESTED: { label: "Ajustes", tone: "danger" },
  APPROVED: { label: "Aprovado", tone: "success" },
  PUBLISHED: { label: "Publicado", tone: "primary" },
  CANCELED: { label: "Cancelada", tone: "neutral" },
};
