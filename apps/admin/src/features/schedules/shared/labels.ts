import { AlertTriangle, CheckCircle2, Clock, LogOut, MailX, MapPin, Repeat, XCircle } from "lucide-react";
import type { StatusMap } from "@/components/kit";
import type { EventStatus, Periodicity, ScalePeriod, VolunteeringStatus } from "./types";

export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
export const WEEKDAYS_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export const PERIOD_LABELS: Record<ScalePeriod, string> = { MORNING: "Manhã", AFTERNOON: "Tarde", EVENING: "Noite" };

export const PERIODICITY_LABELS: Record<Periodicity, string> = {
  DAILY: "Todo dia",
  WEEKLY: "Toda semana",
  BIWEEKLY: "A cada 2 semanas",
  TRIWEEKLY: "A cada 3 semanas",
  EVERY_28_DAYS: "A cada 28 dias",
  EVERY_35_DAYS: "A cada 35 dias",
  EVERY_42_DAYS: "A cada 42 dias",
  EVERY_49_DAYS: "A cada 49 dias",
  MONTHLY: "Todo mês",
  QUARTERLY: "A cada 3 meses",
};

export const VOLUNTEERING_STATUS: StatusMap<VolunteeringStatus> = {
  NOT_NOTIFIED: { label: "Não notificado", tone: "neutral", icon: MailX },
  PENDING: { label: "Aguardando", tone: "warning", icon: Clock },
  CONFIRMED: { label: "Confirmado", tone: "success", icon: CheckCircle2 },
  DECLINED: { label: "Recusou", tone: "danger", icon: XCircle },
  SWAP_REQUESTED: { label: "Troca pedida", tone: "warning", icon: Repeat },
  PRESENT: { label: "Presente", tone: "info", icon: MapPin },
  CHECKED_OUT: { label: "Saiu", tone: "neutral", icon: LogOut },
};

export const EVENT_STATUS: StatusMap<EventStatus> = {
  EMPTY: { label: "Sem escala", tone: "neutral", icon: AlertTriangle },
  DRAFT: { label: "Pré-escala", tone: "warning", icon: Clock },
  DONE: { label: "Notificada", tone: "success", icon: CheckCircle2 },
};

export const SCHEDULES_KEY = ["schedules"] as const;
