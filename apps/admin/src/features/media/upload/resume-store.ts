/**
 * Envios em partes que podem ser retomados depois de recarregar a página: `assetId` por arquivo,
 * guardado no `localStorage` sob a rota-base (`scope`). Falha do `localStorage` (cheio, bloqueado)
 * só desliga a retomada.
 */
const STORAGE_KEY = "media-upload-resume";

type ResumeMap = Record<string, string>;

/** Identidade do arquivo: nome, tamanho e data de modificação. */
export function fileIdentity(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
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

export function clearResume(scope: string, identity: string): void {
  const map = read();
  const key = entryKey(scope, identity);
  if (!(key in map)) return;
  delete map[key];
  write(map);
}
