import type { BriefingValues } from "./briefing-schema";

export interface BriefingDraft {
  values: BriefingValues;
  step: number;
  formToken: string;
  formTokenAt: number;
  attachments: { assetId: string; name: string }[];
}

/** O token da API vale 120 minutos; o painel o descarta antes, com folga. */
const TOKEN_MAX_AGE_MS = 110 * 60_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function isDraft(v: unknown): v is BriefingDraft {
  if (!isObject(v)) return false;
  return (
    isObject(v.values) &&
    isObject(v.values.requester) &&
    Array.isArray(v.values.items) &&
    typeof v.step === "number" &&
    typeof v.formToken === "string" &&
    typeof v.formTokenAt === "number" &&
    Array.isArray(v.attachments) &&
    v.attachments.every((a) => isObject(a) && typeof a.assetId === "string" && typeof a.name === "string")
  );
}

/** Rascunho da aba (`sessionStorage`); ausente, quebrado ou de outro formato = `null`. */
export function loadDraft(key: string): BriefingDraft | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isDraft(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDraft(key: string, draft: BriefingDraft): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    /* armazenamento cheio ou bloqueado: o formulário segue sem rascunho */
  }
}

export function clearDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ver saveDraft */
  }
}

export function tokenStillValid(draft: BriefingDraft, now: number = Date.now()): boolean {
  return now - draft.formTokenAt < TOKEN_MAX_AGE_MS;
}
