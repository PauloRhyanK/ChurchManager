import { Images, Lock, PackageCheck } from "lucide-react";
import type { StatusMap } from "@/components/kit";
import type { PackageStatus, PaymentState, ReleaseReason } from "./types";

export const PACKAGE_STATUS_LABEL: StatusMap<PackageStatus> = {
  OFFERED: { label: "Oferecido", tone: "info", icon: Images },
  RELEASED: { label: "Liberado", tone: "success", icon: PackageCheck },
  EXPIRED: { label: "Encerrado", tone: "neutral", icon: Lock },
};

export const RELEASE_REASON_LABEL: Record<ReleaseReason, string> = {
  PAID: "Contribuição",
  FREE_ALBUM: "Álbum sem custo",
  COURTESY: "Cortesia",
};

export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = {
  PENDING: "Aguardando pagamento",
  PAID: "Pago",
  REFUNDED: "Devolvido",
};

/** `plural(1, "pacote", "pacotes")` = "1 pacote". */
export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
