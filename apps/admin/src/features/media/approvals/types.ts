/** Contrato da aprovação de versões (`apps/api/src/modules/media/approvals`). Horários em ISO. */
import type { MediaAsset } from "../types";

export type DeliverableState =
  | "DRAFT"
  | "IN_APPROVAL"
  | "APPROVED"
  | "APPROVED_WITH_NOTES"
  | "CHANGES_REQUESTED"
  | "WITHDRAWN"
  | "SUPERSEDED";
export type ApprovalDecision = "APPROVED" | "APPROVED_WITH_NOTES" | "CHANGES_REQUESTED";
export type ApprovalStepStatus = "WAITING" | "OPEN" | "DECIDED" | "SKIPPED";
export type ApproverType = "REQUESTER" | "COORDINATION" | "USER";
/** Como mostrar o arquivo: `FILE` é só para baixar. */
export type FileMedia = "IMAGE" | "VIDEO" | "AUDIO" | "FILE";

/** Onde o comentário aponta: ponto da imagem (0 a 1) ou instante do vídeo; sem nenhum, é do arquivo todo. */
export type AnnotationTarget = { posX?: number; posY?: number; timeSeconds?: number };
export type NewAnnotation = AnnotationTarget & { body: string };

export interface Annotation {
  id: string;
  stepId: string | null;
  authorName: string;
  body: string;
  posX: number | null;
  posY: number | null;
  timeSeconds: number | null;
  resolvedAt: string | null;
  createdAt: string;
  canDelete: boolean;
}

export interface DeliverableFile {
  id: string;
  label: string | null;
  sortOrder: number;
  asset: MediaAsset;
  media: FileMedia;
  /** Imagem na versão web; vídeo e áudio por 1 hora; o resto para baixar. `null` enquanto processa. */
  url: string | null;
  annotations: Annotation[];
}

export interface ApprovalStep {
  id: string;
  stepOrder: number;
  approverType: ApproverType;
  approverName: string;
  /** Contato: só vem para a coordenação. */
  approverPhone: string | null;
  approverEmail: string | null;
  status: ApprovalStepStatus;
  decision: ApprovalDecision | null;
  decisionNote: string | null;
  skipReason: string | null;
  dueAt: string | null;
  overdue: boolean;
  openedAt: string | null;
  decidedAt: string | null;
  /** `null` em etapa respondida: foi pelo link. */
  decidedByName: string | null;
  decidedOnBehalf: boolean;
  canDecide: boolean;
  /** Só na etapa externa aberta e para quem mexe na demanda. */
  approvalUrl: string | null;
  whatsappUrl: string | null;
}

export interface Deliverable {
  id: string;
  version: number;
  state: DeliverableState;
  notes: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  sentForApprovalAt: string | null;
  decidedAt: string | null;
  files: DeliverableFile[];
  steps: ApprovalStep[];
}

export type SendPreviewStep = Pick<ApprovalStep, "stepOrder" | "approverType" | "approverName" | "approverPhone" | "approverEmail">;
export interface SendPreview {
  steps: SendPreviewStep[];
  noApprovers: boolean;
}

export interface PendingApproval {
  stepId: string;
  deliverableId: string;
  task: { id: string; number: number; title: string };
  version: number;
  dueAt: string | null;
  overdue: boolean;
}

export interface DraftBody {
  notes: string | null;
  files: { assetId: string; label: string | null }[];
}
/** Contato do aprovador externo: campo ausente mantém o que está; `null` limpa. */
export interface ApproverContact {
  name: string;
  phone?: string | null;
  email?: string | null;
}
export interface DecisionBody {
  decision: ApprovalDecision;
  note?: string;
  onBehalf?: boolean;
}
