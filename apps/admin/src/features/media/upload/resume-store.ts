/**
 * Envios em partes que podem ser retomados depois de recarregar a página: `assetId` por arquivo,
 * guardado no `localStorage` sob o destino do envio (`scope`, ver `resumeScope`). Falha do `localStorage` (cheio, bloqueado)
 * só desliga a retomada.
 */
const STORAGE_KEY = "media-upload-resume";

type ResumeMap = Record<string, string>;

/** Identidade do arquivo: nome, tamanho e data de modificação. */
export function fileIdentity(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

/** Serialização estável: chaves em ordem, para o mesmo destino dar sempre o mesmo texto. */
function stable(fields: Record<string, string | null> | undefined): [string, string | null][] {
  return Object.entries(fields ?? {})
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Resumo de 53 bits (cyrb53) em base 36: chave de busca, não proteção. */
function digest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * Escopo da retomada: o destino do envio (rota-base, `beginFields` e `tokenFields`). Vai só o
 * resumo para o `localStorage`, nunca o token em texto puro. Destino diferente não retoma.
 */
export function resumeScope(
  baseUrl: string,
  beginFields?: Record<string, string | null>,
  tokenFields?: Record<string, string>,
): string {
  return `s${digest(JSON.stringify([baseUrl, stable(beginFields), stable(tokenFields)]))}`;
}

const entryKey = (scope: string, identity: string) => `${scope}::${identity}`;

function read(): ResumeMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as ResumeMap) : {};
  } catch {
    return {};
  }
}

function write(map: ResumeMap): void {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Sem armazenamento local: o envio só não poderá ser retomado.
  }
}

export function saveResume(scope: string, identity: string, assetId: string): void {
  write({ ...read(), [entryKey(scope, identity)]: assetId });
}

export function findResume(scope: string, identity: string): string | null {
  const value = read()[entryKey(scope, identity)];
  return typeof value === "string" && value ? value : null;
}

/** Com `assetId`, só apaga se a nota ainda for desse envio (outro pode tê-la regravado). */
export function clearResume(scope: string, identity: string, assetId?: string | null): void {
  const map = read();
  const key = entryKey(scope, identity);
  if (!(key in map)) return;
  if (assetId && map[key] !== assetId) return;
  delete map[key];
  write(map);
}
