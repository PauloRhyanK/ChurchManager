import {
  CheckCircle2,
  CircleDashed,
  ClockAlert,
  Images,
  Loader2,
  Lock,
  ScanSearch,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import type { StatusMap } from "@/components/kit";
import type { AlbumCounts, AlbumDisplayState, AlbumExclusion } from "./types";

export const ALBUM_STATE: StatusMap<AlbumDisplayState> = {
  WAITING_UPLOAD: { label: "Aguardando envio", tone: "neutral", icon: CircleDashed },
  PROCESSING: { label: "Processando", tone: "info", icon: Loader2 },
  RECEIVING: { label: "Recebendo fotos", tone: "info", icon: UploadCloud },
  CURATION: { label: "Em curadoria", tone: "primary", icon: Sparkles },
  READY: { label: "Pronto", tone: "success", icon: CheckCircle2 },
  RECOGNIZING: { label: "Reconhecendo", tone: "info", icon: ScanSearch },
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

/** "1 pessoa" / "3 pessoas". */
export const peopleCount = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "pessoa" : "pessoas"}`;

/**
 * "Encerrar apaga 388 fotos do álbum. Os 24 destaques continuam no acervo. Não tem volta."
 * Publicado, o que foi liberado não é apagado, e a conta não é só a dos destaques.
 */
export function closeWarning({ photos, highlights }: Pick<AlbumCounts, "photos" | "highlights">, published = false): string {
  const kept =
    highlights === 0
      ? "Nenhuma foto é destaque, então nada vai para o acervo."
      : highlights === 1
        ? "O destaque continua no acervo."
        : `Os ${highlights.toLocaleString("pt-BR")} destaques continuam no acervo.`;
  if (published) {
    return `Encerrar apaga as fotos que não são destaque nem foram liberadas. ${kept} Os pacotes liberados continuam para baixar; os só oferecidos deixam de valer. Não tem volta.`;
  }
  return `Encerrar apaga ${photoCount(photos - highlights)} do álbum. ${kept} Não tem volta.`;
}
