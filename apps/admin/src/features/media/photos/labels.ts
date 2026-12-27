import {
  CheckCircle2,
  CircleDashed,
  ClockAlert,
  Images,
  Loader2,
  Lock,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import type { StatusMap } from "@/components/kit";
import type { AlbumDisplayState, AlbumExclusion } from "./types";

export const ALBUM_STATE: StatusMap<AlbumDisplayState> = {
  WAITING_UPLOAD: { label: "Aguardando envio", tone: "neutral", icon: CircleDashed },
  PROCESSING: { label: "Processando", tone: "info", icon: Loader2 },
  RECEIVING: { label: "Recebendo fotos", tone: "info", icon: UploadCloud },
  CURATION: { label: "Em curadoria", tone: "primary", icon: Sparkles },
  READY: { label: "Pronto", tone: "success", icon: CheckCircle2 },
  PUBLISHED: { label: "Publicado", tone: "success", icon: Images },
  OVERDUE: { label: "Prazo vencido", tone: "warning", icon: ClockAlert },
  CLOSING: { label: "Encerrando", tone: "info", icon: Loader2 },
  CLOSED: { label: "Encerrado", tone: "neutral", icon: Lock },
};

export const EXCLUSION_LABEL: Record<AlbumExclusion, string> = {
  QUALITY: "Qualidade",
  DUPLICATE: "Repetida",
  MINOR: "Criança em destaque",
  SENSITIVE: "Momento reservado",
  OTHER: "Outro",
};
export const EXCLUSIONS = Object.keys(EXCLUSION_LABEL) as AlbumExclusion[];

/** "1 foto" / "412 fotos". */
export const photoCount = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "foto" : "fotos"}`;
