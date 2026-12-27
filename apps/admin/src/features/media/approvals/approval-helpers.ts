import type { StatusTone } from "@/components/kit";
import type { ApprovalDecision, ApprovalStep, DeliverableState } from "./types";

export const STATE_LABEL: Record<DeliverableState, string> = {
  DRAFT: "Rascunho",
  IN_APPROVAL: "Em aprovação",
  APPROVED: "Aprovada",
  APPROVED_WITH_NOTES: "Aprovada com ajuste",
  CHANGES_REQUESTED: "Ajustes pedidos",
  WITHDRAWN: "Retirada",
  SUPERSEDED: "Substituída",
};

export const STATE_TONE: Record<DeliverableState, StatusTone> = {
  DRAFT: "neutral",
  IN_APPROVAL: "info",
  APPROVED: "success",
  APPROVED_WITH_NOTES: "success",
  CHANGES_REQUESTED: "warning",
  WITHDRAWN: "neutral",
  SUPERSEDED: "neutral",
};

/** O que cada resposta vira no botão, no selo e no histórico. */
export const DECISION: Record<ApprovalDecision, { action: string; label: string; verb: string; tone: StatusTone }> = {
  APPROVED: { action: "Aprovar", label: "Aprovou", verb: "aprovou", tone: "success" },
  APPROVED_WITH_NOTES: { action: "Aprovar com ajuste", label: "Aprovou com ajuste", verb: "aprovou com ajuste", tone: "success" },
  CHANGES_REQUESTED: { action: "Pedir ajustes", label: "Pediu ajustes", verb: "pediu ajustes", tone: "warning" },
};

export type StepSituation = "Aguardando a vez" | "Aberta" | "Visto" | "Respondida" | "Pulada";

/** "Visto" = a etapa está aberta e a pessoa já abriu o link. */
export function stepSituation(step: Pick<ApprovalStep, "status" | "openedAt">): StepSituation {
  if (step.status === "WAITING") return "Aguardando a vez";
  if (step.status === "DECIDED") return "Respondida";
  if (step.status === "SKIPPED") return "Pulada";
  return step.openedAt ? "Visto" : "Aberta";
}

/** "Pedir ajustes" e "Aprovar com ajuste" precisam dizer o quê: um comentário no arquivo ou a observação. */
export function needsComment(decision: ApprovalDecision, myComments: number, note: string): boolean {
  return decision !== "APPROVED" && myComments === 0 && note.trim() === "";
}

/** Cada arquivo com o da versão anterior: pelo rótulo ou, os dois sem rótulo, pela posição. */
export function pairFiles<T extends { id: string; label: string | null }>(current: T[], previous: T[]): { current: T; previous: T | null }[] {
  const key = (file: T | undefined) => file?.label?.trim().toLowerCase() ?? "";
  return current.map((file, i) => {
    const label = key(file);
    if (label) return { current: file, previous: previous.find((p) => key(p) === label) ?? null };
    const same = previous[i];
    return { current: file, previous: same && !key(same) ? same : null };
  });
}

/** Ponto do clique em fração da imagem (0 a 1), com 4 casas. */
export function pointFromClick(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): { posX: number; posY: number } {
  const fraction = (at: number, start: number, size: number) =>
    size > 0 ? Math.round(Math.min(1, Math.max(0, (at - start) / size)) * 10_000) / 10_000 : 0;
  return { posX: fraction(clientX, rect.left, rect.width), posY: fraction(clientY, rect.top, rect.height) };
}

/** 75 → "1:15"; 3675 → "1:01:15". */
export function formatInstant(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(total % 60)}` : `${m}:${two(total % 60)}`;
}

/** Frase do histórico para os tipos da aprovação; `null` para os demais. */
export function describeApprovalEvent(kind: string, meta: Record<string, unknown> | null, actorName: string | null): string | null {
  const m = meta ?? {};
  const who = actorName ?? "Sistema";
  const version = `versão ${String(m.version ?? "—")}`;
  const reason = typeof m.reason === "string" && m.reason ? `: ${m.reason}` : "";
  switch (kind) {
    case "DELIVERABLE_ADDED":
      return `${who} criou a ${version}`;
    case "SENT_FOR_APPROVAL":
      return m.noApprovers ? `${who} enviou a ${version}: aprovada na hora, sem aprovadores` : `${who} enviou a ${version} para aprovação`;
    case "DECISION": {
      const approver = typeof m.approverName === "string" ? m.approverName : "Aprovador";
      const byLink = m.via === "LINK";
      const verb = DECISION[m.decision as ApprovalDecision]?.verb ?? "respondeu";
      const what = m.decision === "CHANGES_REQUESTED" ? `${verb} na ${version}` : `${verb} a ${version}`;
      const behalf = m.onBehalf ? ` em nome de ${approver}` : "";
      return `${byLink ? approver : who} ${what}${behalf}, ${byLink ? "pelo link" : "pelo painel"}`;
    }
    case "STEP_SKIPPED":
      return `${who} pulou a etapa ${String(m.stepOrder ?? "—")} da ${version}${reason}`;
    case "WITHDRAWN":
      return `${who} retirou a ${version}${reason}`;
    case "LINK_RESENT":
      return `${who} reenviou o link da ${version}`;
    case "ROUNDS_ALERT":
      return `Muitas rodadas: rodada ${String(m.round ?? "—")}`;
    default:
      return null;
  }
}

type ContactFields = { name: string; phone: string; email: string };

/** Só o que mudou no contato: apagar um campo que veio preenchido limpa (`null`); o que veio vazio e ficou vazio não vai. */
export function contactChanges(before: ContactFields, after: ContactFields): { name?: string; phone?: string | null; email?: string | null } {
  return {
    ...(after.name === before.name ? {} : { name: after.name }),
    ...(after.phone === before.phone ? {} : { phone: after.phone || null }),
    ...(after.email === before.email ? {} : { email: after.email || null }),
  };
}
