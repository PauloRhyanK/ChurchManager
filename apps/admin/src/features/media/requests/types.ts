/** Tipos da etapa de pedidos (contrato da API em `apps/api/src/modules/media/requests`). */
import type { MediaAsset } from "../types";

export type MediaRequestMessageAuthor = "REQUESTER" | "TEAM";

export type MediaChannel = "INSTAGRAM" | "WHATSAPP" | "SCREEN" | "SITE" | "PRINT" | "PULPIT" | "OTHER";
export type MediaRequestStatus = "RECEIVED" | "NEEDS_INFO" | "ACCEPTED" | "REJECTED" | "CANCELED";
export type MediaTaskStatus =
  | "TODO"
  | "IN_PROGRESS"
  | "IN_APPROVAL"
  | "CHANGES_REQUESTED"
  | "APPROVED"
  | "PUBLISHED"
  | "CANCELED";

export interface PieceTypeQuestion {
  key: string;
  label: string;
  type: "TEXT" | "NUMBER" | "SELECT";
  /** Só em `SELECT`. */
  options?: string[];
  required: boolean;
}

export interface BriefingPieceType {
  id: string;
  name: string;
  description: string | null;
  minLeadDays: number;
  extraQuestions: PieceTypeQuestion[];
}

/** `GET /briefing` (público) e `GET /briefing-form` do painel (sem `formToken`, `church` e `intro`). */
export interface BriefingConfig {
  formToken?: string;
  church?: { name: string; logoUrl: string | null };
  intro?: string | null;
  ministries: { id: string; name: string }[];
  events: { id: string; title: string; startsAt: string; location: string | null }[];
  pieceTypes: BriefingPieceType[];
  channels: MediaChannel[];
  limits: { maxItems: number; maxAttachments: number; maxAttachmentBytes: number };
}

export interface BriefingBodyItem {
  pieceTypeId: string;
  quantity: number;
  answers: Record<string, string | number>;
  notes: string | null;
}

/** Corpo de `POST /briefing` (os campos de `SubmitBriefingDto`; `formToken`, `attachmentIds` e `website` só se passados). */
export interface BriefingBody {
  requester: { name: string; phone: string; email: string | null };
  ministryId: string | null;
  ministryOther: string | null;
  eventId: string | null;
  title: string;
  objective: string;
  audience: string | null;
  mandatoryText: string | null;
  referenceLinks: string[];
  channels: MediaChannel[];
  campaignStartDate: string | null;
  dueDate: string;
  urgentReason: string | null;
  approver: { name: string | null; phone: string | null; email: string | null } | null;
  items: BriefingBodyItem[];
  formToken?: string;
  attachmentIds?: string[];
  website?: string;
}

export interface BriefingResult {
  number: number;
  urgent: boolean;
  trackingUrl: string;
}

/** `GET /requests/:token` (acompanhamento sem login). */
export interface TrackingView {
  number: number;
  status: MediaRequestStatus;
  title: string;
  createdAt: string;
  dueDate: string;
  urgent: boolean;
  rejectReason: string | null;
  canReply: boolean;
  canCancel: boolean;
  items: {
    pieceType: string;
    quantity: number;
    /** `approvalUrl`: página do aprovador, quando é a vez de quem pediu. */
    task: { number: number; status: MediaTaskStatus; dueDate: string | null; approvalUrl: string | null } | null;
  }[];
  messages: { author: MediaRequestMessageAuthor; authorName: string; body: string; createdAt: string }[];
}

export interface RequestListItem {
  id: string;
  number: number;
  title: string;
  status: MediaRequestStatus;
  urgent: boolean;
  requesterName: string;
  ministry: { id: string; name: string } | null;
  ministryOther: string | null;
  dueDate: string;
  createdAt: string;
  items: { pieceTypeName: string; quantity: number }[];
}

/** `GET /requests/:id` (painel). */
export interface RequestDetail {
  id: string;
  number: number;
  status: MediaRequestStatus;
  origin: string;
  urgent: boolean;
  urgentReason: string | null;
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string | null;
  ministryId: string | null;
  ministryOther: string | null;
  eventId: string | null;
  title: string;
  objective: string;
  audience: string | null;
  mandatoryText: string | null;
  referenceLinks: string[];
  channels: MediaChannel[];
  campaignStartDate: string | null;
  dueDate: string;
  approverName: string | null;
  approverPhone: string | null;
  approverEmail: string | null;
  triagedById: string | null;
  triagedByName: string | null;
  triagedAt: string | null;
  rejectReason: string | null;
  createdAt: string;
  updatedAt: string;
  ministry: { id: string; name: string } | null;
  event: { id: string; title: string; startsAt: string } | null;
  items: {
    id: string;
    pieceTypeId: string;
    pieceTypeName: string;
    minLeadDays: number;
    lateByDays: number;
    quantity: number;
    notes: string | null;
    answers: { label: string; value: unknown }[];
    task: {
      id: string;
      number: number;
      title: string;
      status: MediaTaskStatus;
      dueDate: string | null;
      assignee: { id: string; name: string } | null;
    } | null;
  }[];
  attachments: MediaAsset[];
  messages: { author: MediaRequestMessageAuthor; authorName: string; body: string; createdAt: string }[];
  trackingUrl: string;
  whatsappUrl: string;
}

export interface TaskListItem {
  id: string;
  number: number;
  title: string;
  pieceTypeName: string | null;
  status: MediaTaskStatus;
  urgent: boolean;
  assignee: { id: string; name: string } | null;
  dueDate: string | null;
  request: { id: string; number: number } | null;
}
