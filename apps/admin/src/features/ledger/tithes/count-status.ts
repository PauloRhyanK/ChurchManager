import { Ban, CheckCircle2, ClipboardCheck, FileEdit, Hourglass } from "lucide-react";
import type { StatusMap } from "@/components/kit";
import type { CountStatus } from "./tithes-api";

export const COUNT_STATUS: StatusMap<CountStatus> = {
  DRAFT: { label: "Rascunho", tone: "neutral", icon: FileEdit },
  COUNTED: { label: "Aguardando conferência", tone: "warning", icon: Hourglass },
  CONFERRED: { label: "Conferida", tone: "info", icon: ClipboardCheck },
  POSTED: { label: "Lançada no caixa", tone: "success", icon: CheckCircle2 },
  CANCELED: { label: "Cancelada", tone: "neutral", icon: Ban },
};
