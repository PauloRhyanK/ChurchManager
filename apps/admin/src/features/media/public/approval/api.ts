import { api } from "@/lib/api";
import { annotationBody } from "../../approvals/api";
import type { ApprovalDecision, ApprovalStepStatus, DeliverableState, FileMedia, NewAnnotation } from "../../approvals/types";
import { mediaPublicBase } from "../../api";

export interface PublicAnnotation {
  id: string;
  authorName: string;
  body: string;
  posX: number | null;
  posY: number | null;
  timeSeconds: number | null;
  /** Escrito por este link. */
  mine: boolean;
  createdAt: string;
}
export interface PublicFile {
  id: string;
  label: string | null;
  media: FileMedia;
  width: number | null;
  height: number | null;
  url: string | null;
  thumbUrl: string | null;
  annotations: PublicAnnotation[];
}
export interface PublicApprovalView {
  church: { name: string; logoUrl: string | null };
  task: { number: number; title: string; pieceType: string | null };
  briefing: { objective: string; mandatoryText: string | null } | null;
  step: {
    order: number;
    count: number;
    status: ApprovalStepStatus;
    approverName: string;
    dueAt: string | null;
    decision: ApprovalDecision | null;
    canDecide: boolean;
  };
  version: { number: number; notes: string | null; state: DeliverableState; files: PublicFile[] };
  previous: { number: number; state: DeliverableState; files: PublicFile[] } | null;
}

/** Página do aprovador, sem login: o token do link vai só no caminho. */
export function publicApprovalApi(slug: string) {
  const page = (token: string) => `${mediaPublicBase(encodeURIComponent(slug))}/approvals/${encodeURIComponent(token)}`;
  return {
    get: async (token: string): Promise<PublicApprovalView> => (await api.get(page(token))).data,
    annotate: async (token: string, fileId: string, a: NewAnnotation): Promise<PublicAnnotation> =>
      (await api.post(`${page(token)}/annotations`, annotationBody(fileId, a))).data,
    removeAnnotation: async (token: string, id: string): Promise<void> => {
      await api.delete(`${page(token)}/annotations/${id}`);
    },
    decide: async (token: string, body: { decision: ApprovalDecision; note?: string }): Promise<PublicApprovalView> =>
      (await api.post(`${page(token)}/decision`, { decision: body.decision, ...(body.note ? { note: body.note } : {}) })).data,
  };
}
