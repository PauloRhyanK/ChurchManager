import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";
import type {
  Annotation,
  ApproverContact,
  DecisionBody,
  Deliverable,
  DraftBody,
  NewAnnotation,
  PendingApproval,
  SendPreview,
} from "./types";

export const approvalKeys = {
  list: (taskId: string) => ["media", "deliverables", taskId] as const,
  /** Dentro de `taskKeys.all`: relê junto com o quadro. */
  pending: ["media", "tasks", "pending-approvals"] as const,
};

/** Rota-base do envio de arquivos da demanda (o `useMediaUpload` acrescenta `/uploads`). */
export const taskUploadBase = (taskId: string) => `${MEDIA_BASE}/tasks/${taskId}`;

const list = (taskId: string) => `${MEDIA_BASE}/tasks/${taskId}/deliverables`;
const one = (taskId: string, did: string) => `${list(taskId)}/${did}`;
const step = (id: string) => `${MEDIA_BASE}/approval-steps/${id}`;
const annotation = (id: string) => `${MEDIA_BASE}/annotations/${id}`;

function draftBody(body: DraftBody) {
  return { notes: body.notes, files: body.files.map((f) => ({ assetId: f.assetId, label: f.label })) };
}
/** Só os campos presentes: ausente e `null` são coisas diferentes para a API. */
function contactBody(c: Partial<ApproverContact>) {
  return {
    ...(c.name === undefined ? {} : { name: c.name }),
    ...(c.phone === undefined ? {} : { phone: c.phone }),
    ...(c.email === undefined ? {} : { email: c.email }),
  };
}
export function annotationBody(deliverableFileId: string, a: NewAnnotation) {
  return {
    deliverableFileId,
    body: a.body,
    ...(a.posX === undefined ? {} : { posX: a.posX }),
    ...(a.posY === undefined ? {} : { posY: a.posY }),
    ...(a.timeSeconds === undefined ? {} : { timeSeconds: a.timeSeconds }),
  };
}

/** Uma função por rota, com o nome do que ela faz. */
export const approvalsApi = {
  list: async (taskId: string): Promise<Deliverable[]> => (await api.get(list(taskId))).data,
  createDraft: async (taskId: string, body: DraftBody): Promise<Deliverable> => (await api.post(list(taskId), draftBody(body))).data,
  updateDraft: async (taskId: string, did: string, body: DraftBody): Promise<Deliverable> =>
    (await api.patch(one(taskId, did), draftBody(body))).data,
  removeDraft: async (taskId: string, did: string): Promise<void> => {
    await api.delete(one(taskId, did));
  },
  sendPreview: async (taskId: string, did: string): Promise<SendPreview> => (await api.get(`${one(taskId, did)}/send-preview`)).data,
  send: async (taskId: string, did: string, requesterApprover?: ApproverContact): Promise<Deliverable> =>
    (await api.post(`${one(taskId, did)}/send`, requesterApprover ? { requesterApprover: contactBody(requesterApprover) } : {})).data,
  withdraw: async (taskId: string, did: string): Promise<Deliverable> => (await api.post(`${one(taskId, did)}/withdraw`, {})).data,
  annotate: async (taskId: string, did: string, fileId: string, a: NewAnnotation): Promise<Annotation> =>
    (await api.post(`${one(taskId, did)}/annotations`, annotationBody(fileId, a))).data,
  removeAnnotation: async (id: string): Promise<void> => {
    await api.delete(annotation(id));
  },
  setResolved: async (id: string, resolved: boolean): Promise<Annotation> =>
    (await api.post(`${annotation(id)}/${resolved ? "resolve" : "reopen"}`)).data,
  decide: async (stepId: string, body: DecisionBody): Promise<Deliverable> =>
    (
      await api.post(`${step(stepId)}/decision`, {
        decision: body.decision,
        ...(body.note ? { note: body.note } : {}),
        ...(body.onBehalf ? { onBehalf: true } : {}),
      })
    ).data,
  resend: async (stepId: string, contact: Partial<ApproverContact>): Promise<{ approvalUrl: string; whatsappUrl: string | null }> =>
    (await api.post(`${step(stepId)}/resend`, contactBody(contact))).data,
  skip: async (stepId: string, reason: string): Promise<Deliverable> => (await api.post(`${step(stepId)}/skip`, { reason })).data,
  pending: async (): Promise<PendingApproval[]> => (await api.get(`${MEDIA_BASE}/approvals/pending`)).data,
};
