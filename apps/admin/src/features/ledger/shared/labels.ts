import { AlertCircle, ArrowLeftRight, Ban, CheckCircle2, Clock, Hourglass } from "lucide-react";
import type { StatusMap } from "@/components/kit";
import type {
  LedgerAccountKind,
  LedgerCostCenterKind,
  LedgerEntry,
  LedgerPaymentMethod,
  LedgerRecurrenceFrequency,
} from "./types";

export const ACCOUNT_KIND_LABELS: Record<LedgerAccountKind, string> = {
  BANK: "Conta bancária",
  CASH: "Caixa em espécie",
  GATEWAY: "Conta de recebimento (Asaas)",
  INVESTMENT: "Aplicação",
};

export const PAYMENT_METHOD_LABELS: Record<LedgerPaymentMethod, string> = {
  CASH: "Dinheiro",
  PIX: "Pix",
  CREDIT_CARD: "Cartão de crédito",
  DEBIT_CARD: "Cartão de débito",
  BOLETO: "Boleto",
  BANK_TRANSFER: "Transferência",
  CHECK: "Cheque",
  OTHER: "Outro",
};

export const COST_CENTER_KIND_LABELS: Record<LedgerCostCenterKind, string> = {
  GENERAL: "Geral",
  MINISTRY: "Ministério",
  BRANCH: "Filial",
  EVENT: "Evento",
  CELL: "Célula",
  PROJECT: "Projeto",
};

export const FREQUENCY_LABELS: Record<LedgerRecurrenceFrequency, string> = {
  WEEKLY: "Toda semana",
  BIWEEKLY: "A cada 2 semanas",
  MONTHLY: "Todo mês",
  BIMONTHLY: "A cada 2 meses",
  QUARTERLY: "A cada 3 meses",
  SEMIANNUAL: "A cada 6 meses",
  YEARLY: "Todo ano",
};

export const SOURCE_LABELS: Record<string, string> = {
  MANUAL: "Manual",
  RECURRENCE: "Recorrência",
  TITHE: "Dízimo",
  CASH_COUNT: "Contagem de culto",
  ASAAS: "Asaas",
  EVENT: "Evento",
  CELL: "Célula",
  IMPORT: "Importação",
};

export const ENTRY_STATUS: StatusMap = {
  OPEN: { label: "Em aberto", tone: "warning", icon: Clock },
  OVERDUE: { label: "Vencido", tone: "danger", icon: AlertCircle },
  PAID_INCOME: { label: "Recebido", tone: "success", icon: CheckCircle2 },
  PAID_EXPENSE: { label: "Pago", tone: "success", icon: CheckCircle2 },
  TRANSFER: { label: "Transferido", tone: "info", icon: ArrowLeftRight },
  CANCELED: { label: "Cancelado", tone: "neutral", icon: Ban },
  PENDING_APPROVAL: { label: "Aguardando aprovação", tone: "info", icon: Hourglass },
};

/** Chave de `ENTRY_STATUS` para um lançamento (considera vencido e aprovação pendente). */
export function entryStatusKey(e: Pick<LedgerEntry, "kind" | "status" | "dueDate" | "approvalStatus">, today: string): string {
  if (e.status === "CANCELED") return "CANCELED";
  if (e.status === "PAID") return e.kind === "TRANSFER" ? "TRANSFER" : e.kind === "INCOME" ? "PAID_INCOME" : "PAID_EXPENSE";
  if (e.approvalStatus === "PENDING") return "PENDING_APPROVAL";
  if (e.dueDate && e.dueDate < today) return "OVERDUE";
  return "OPEN";
}
