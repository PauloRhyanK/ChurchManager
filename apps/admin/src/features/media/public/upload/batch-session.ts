/**
 * O envio em curso, guardado no aparelho para continuar depois de recarregar a página. Sai ao
 * concluir, quando a API recusa a sessão e depois de 12 horas (validade do `batchToken`). Sem
 * `localStorage` (cheio ou bloqueado), só não dá para continuar depois de recarregar.
 */
export interface BatchSession {
  batchToken: string;
  name: string;
  contact: string;
  /** Instante (ms) em que o lote foi aberto. */
  startedAt: number;
}

/** O que já foi mandado neste lote. */
export interface BatchFiles {
  /** `nome|tamanho` do que chegou: escolher de novo a mesma foto não a manda duas vezes. */
  sent: string[];
  /** Envios simples abertos e não concluídos: não dá para retomar, são cancelados ao voltar. */
  open: string[];
  /** `nome|tamanho` do que foi escolhido e ainda não chegou: o navegador não guarda os arquivos em si. */
  pending: string[];
}

const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const sessionKey = (linkToken: string) => `media.upload.${linkToken}`;
const filesKey = (linkToken: string) => `media.upload.${linkToken}.files`;

function read(key: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sem armazenamento local: o envio segue, só não continua depois de recarregar.
  }
}

export function loadBatchSession(linkToken: string, now: number = Date.now()): BatchSession | null {
  const s = read(sessionKey(linkToken));
  if (!s || typeof s.batchToken !== "string" || typeof s.startedAt !== "number") return null;
  if (now - s.startedAt >= MAX_AGE_MS) return null;
  return {
    batchToken: s.batchToken,
    name: typeof s.name === "string" ? s.name : "",
    contact: typeof s.contact === "string" ? s.contact : "",
    startedAt: s.startedAt,
  };
}

/** Começa um envio: a lista de arquivos do anterior não vale para este. */
export function saveBatchSession(linkToken: string, session: BatchSession): void {
  clearBatchSession(linkToken);
  write(sessionKey(linkToken), session);
}

export function clearBatchSession(linkToken: string): void {
  try {
    localStorage.removeItem(sessionKey(linkToken));
    localStorage.removeItem(filesKey(linkToken));
  } catch {
    // Nada guardado.
  }
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function loadBatchFiles(linkToken: string): BatchFiles {
  const f = read(filesKey(linkToken));
  return { sent: strings(f?.sent), open: strings(f?.open), pending: strings(f?.pending) };
}

export function saveBatchFiles(linkToken: string, files: BatchFiles): void {
  write(filesKey(linkToken), files);
}
