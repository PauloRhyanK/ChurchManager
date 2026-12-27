import { api } from "@/lib/api";
import { MEDIA_BASE } from "../api";

export type PieceTypeQuestion = {
  key: string;
  label: string;
  type: "TEXT" | "NUMBER" | "SELECT";
  /** Só em `SELECT`. */
  options?: string[];
  required: boolean;
};

export type PieceTypeApprover = {
  type: "REQUESTER" | "COORDINATION" | "USER";
  /** Só em `USER`. */
  userId?: string;
};

export type PieceType = {
  id: string;
  name: string;
  description: string | null;
  minLeadDays: number;
  extraQuestions: PieceTypeQuestion[];
  defaultChecklist: string[];
  approvalChain: PieceTypeApprover[];
  showInBriefing: boolean;
  active: boolean;
  sortOrder: number;
};

/** Corpo de escrita de um tipo de peça (criar e editar), montado campo a campo. */
export type PieceTypeBody = {
  name: string;
  description: string | null;
  minLeadDays: number;
  extraQuestions: PieceTypeQuestion[];
  defaultChecklist: string[];
  approvalChain: PieceTypeApprover[];
  showInBriefing: boolean;
  active: boolean;
};

export type WorkflowSettings = {
  briefingEnabled: boolean;
  briefingIntro: string | null;
  notifyEmails: string[];
  approvalDueDays: number;
  maxRoundsBeforeAlert: number;
  briefingUrl: string;
};

/** O `PUT` aceita só estes três campos (qualquer outro é 400). */
export type WorkflowSettingsBody = {
  briefingEnabled: boolean;
  briefingIntro: string;
  notifyEmails: string[];
};

export type TeamMember = { id: string; name: string; email: string };

const SETTINGS = `${MEDIA_BASE}/settings`;

export const mediaSettingsKeys = {
  workflow: ["media", "settings", "workflow"] as const,
  pieceTypes: ["media", "settings", "piece-types"] as const,
  team: ["media", "settings", "team"] as const,
};

export const mediaSettingsApi = {
  workflow: async (): Promise<WorkflowSettings> => (await api.get(`${SETTINGS}/workflow`)).data,
  saveWorkflow: async (body: WorkflowSettingsBody): Promise<WorkflowSettings> => (await api.put(`${SETTINGS}/workflow`, body)).data,
  pieceTypes: async (): Promise<PieceType[]> => (await api.get(`${SETTINGS}/piece-types`)).data,
  createPieceType: async (body: PieceTypeBody): Promise<PieceType> => (await api.post(`${SETTINGS}/piece-types`, body)).data,
  /** `PATCH`: campo ausente não muda (desativar manda só `active`). */
  updatePieceType: async (id: string, body: Partial<PieceTypeBody>): Promise<PieceType> =>
    (await api.patch(`${SETTINGS}/piece-types/${id}`, body)).data,
  removePieceType: async (id: string): Promise<{ ok: true }> => (await api.delete(`${SETTINGS}/piece-types/${id}`)).data,
  /** A lista inteira dos ids, na ordem nova. */
  reorderPieceTypes: async (ids: string[]): Promise<PieceType[]> => (await api.put(`${SETTINGS}/piece-types/order`, { ids })).data,
  team: async (): Promise<TeamMember[]> => (await api.get(`${MEDIA_BASE}/team`)).data,
};
