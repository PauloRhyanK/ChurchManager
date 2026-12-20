import { api } from "@/lib/api";

const BASE = "/admin/tenants/me/members/import";

export interface ImportField {
  key: string;
  label: string;
  example: string;
  type?: string;
}
export interface ImportFields {
  fields: ImportField[];
  customFields: ImportField[];
}
export type ImportMode = "CREATE_ONLY" | "CREATE_UPDATE";
export interface RowResult {
  row: number;
  name: string;
  action: "create" | "update" | "skip" | "error";
  message?: string;
}
export interface ImportJob {
  id: string;
  fileName: string;
  status: "RUNNING" | "DONE" | "DONE_ERRORS";
  totalRows: number;
  createdRows: number;
  updatedRows: number;
  skippedRows: number;
  createdByName: string | null;
  createdAt: string;
  finishedAt: string | null;
  errors?: { row: number; name: string; message: string; kind?: string }[];
}

export const importApi = {
  fields: async (): Promise<ImportFields> => (await api.get(`${BASE}/fields`)).data,
  preview: async (body: { mode: ImportMode; startRow: number; rows: Record<string, string>[] }): Promise<{ results: RowResult[] }> =>
    (await api.post(`${BASE}/preview`, { mode: body.mode, startRow: body.startRow, rows: body.rows })).data,
  start: async (body: { fileName: string; totalRows: number }): Promise<ImportJob> =>
    (await api.post(`${BASE}/jobs`, { fileName: body.fileName, totalRows: body.totalRows })).data,
  batch: async (id: string, body: { mode: ImportMode; startRow: number; rows: Record<string, string>[] }): Promise<{ results: RowResult[] }> =>
    (await api.post(`${BASE}/jobs/${id}/batch`, { mode: body.mode, startRow: body.startRow, rows: body.rows })).data,
  finish: async (id: string): Promise<ImportJob> => (await api.post(`${BASE}/jobs/${id}/finish`)).data,
  jobs: async (): Promise<{ items: ImportJob[] }> => (await api.get(`${BASE}/jobs`, { params: { limit: 10 } })).data,
  job: async (id: string): Promise<ImportJob> => (await api.get(`${BASE}/jobs/${id}`)).data,
};
