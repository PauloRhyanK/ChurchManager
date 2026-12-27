import type { MediaAsset, MediaAssetKind } from "../types";
import type { CollectionNode } from "./types";

/** Arquivos por ação em lote (`POST /assets/batch`). */
export const MAX_BATCH = 200;
/** Arquivos por "baixar vários" (um a um; o pacote zip chega na etapa 8). */
export const MAX_BATCH_DOWNLOAD = 20;
/** Níveis da árvore de coleções (raiz = 1), como na API. */
export const MAX_COLLECTION_DEPTH = 4;

/** Etiquetas por arquivo e tamanho do nome, como na API. */
export const MAX_TAGS = 20;
export const MAX_TAG_NAME = 60;

/** Versão web e original: restrito só para a coordenação (`MEDIA_ADMIN` `EDIT`); o resto, para todos. */
export function canOpenFull(asset: Pick<MediaAsset, "usage">, access: { isAdmin: boolean }): boolean {
  return asset.usage !== "RESTRICTED" || access.isAdmin;
}

/** Vizinhos do arquivo na lista de onde a pessoa veio; fora dela (ou nas pontas), `null`. */
export function neighbors(ids: string[], id: string): { prev: string | null; next: string | null } {
  const i = ids.indexOf(id);
  if (i < 0) return { prev: null, next: null };
  return { prev: ids[i - 1] ?? null, next: ids[i + 1] ?? null };
}

/** Brasília é UTC−3 o ano todo (sem horário de verão), como na API. */
const BRASILIA_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Dia (`AAAA-MM-DD`) em Brasília de uma data ISO; sem data, `""`. */
export function capturedDay(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t - BRASILIA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Duração em `m:ss`. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Vídeo e áudio não mudam de tipo por edição, nem outro tipo vira um deles (a API responde 409). */
export const FIXED_KINDS: readonly MediaAssetKind[] = ["VIDEO", "AUDIO"];

/** Tamanho em pt-BR: "8,2 MB". */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: i === 0 ? 0 : 1 })} ${units[i]}`;
}

export interface SelectionState {
  selected: string[];
  /** Último cartão clicado: de onde parte o intervalo do Shift. */
  anchor: string | null;
}

/**
 * Clique marca ou desmarca um arquivo; com Shift, marca o intervalo entre o último clique e este,
 * na ordem do que está carregado. Sem último clique (ou fora da lista), o Shift vale como clique.
 */
export function toggleSelection(state: SelectionState, orderedIds: string[], id: string, shift: boolean): SelectionState {
  const from = state.anchor === null ? -1 : orderedIds.indexOf(state.anchor);
  const to = orderedIds.indexOf(id);
  if (shift && from >= 0 && to >= 0) {
    const range = orderedIds.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { selected: [...state.selected, ...range.filter((r) => !state.selected.includes(r))], anchor: id };
  }
  const selected = state.selected.includes(id) ? state.selected.filter((s) => s !== id) : [...state.selected, id];
  return { selected, anchor: id };
}

/** Nome como a API grava: espaços repetidos viram um, aparado, até 60 caracteres. */
export function cleanTagName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_TAG_NAME).trim();
}

/** Duas grafias que só diferem em maiúscula ou acento são a mesma etiqueta. */
export function tagKey(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Acrescenta os nomes digitados: limpos, sem vazios, sem repetir (a primeira grafia vence) e até 20. */
export function addTagNames(current: string[], raw: string[]): string[] {
  const out = [...current];
  const seen = new Set(current.map(tagKey));
  for (const item of raw) {
    const name = cleanTagName(item);
    if (!name || seen.has(tagKey(name)) || out.length >= MAX_TAGS) continue;
    seen.add(tagKey(name));
    out.push(name);
  }
  return out;
}

export interface FlatCollection {
  node: CollectionNode;
  /** Nível na árvore (raiz = 1). */
  depth: number;
  /** Altura da subárvore que começa aqui (folha = 1). */
  height: number;
}

/** A árvore em lista, na ordem de leitura (pai antes das filhas, na ordem da API). */
export function flattenCollections(nodes: CollectionNode[]): FlatCollection[] {
  const ids = new Set(nodes.map((n) => n.id));
  const kids = new Map<string | null, CollectionNode[]>();
  for (const n of nodes) {
    const parent = n.parentId && ids.has(n.parentId) ? n.parentId : null;
    kids.set(parent, [...(kids.get(parent) ?? []), n]);
  }
  const out: FlatCollection[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number): number => {
    let tallest = 0;
    for (const node of kids.get(parent) ?? []) {
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      const item: FlatCollection = { node, depth, height: 1 };
      out.push(item);
      item.height = 1 + walk(node.id, depth + 1);
      tallest = Math.max(tallest, item.height);
    }
    return tallest;
  };
  walk(null, 1);
  return out;
}

/**
 * Para onde a coleção pode ir: fora ela e as descendentes (seria um ciclo) e os destinos que
 * passariam de 4 níveis. A raiz sempre serve e fica por conta de quem chama.
 */
export function moveTargets(flat: FlatCollection[], id: string): FlatCollection[] {
  const index = flat.findIndex((f) => f.node.id === id);
  if (index < 0) return [];
  const self = flat[index];
  // Na ordem de leitura, as descendentes vêm logo depois, com nível maior.
  let end = index + 1;
  while (end < flat.length && flat[end].depth > self.depth) end += 1;
  return flat.filter((f, i) => (i < index || i >= end) && f.depth + self.height <= MAX_COLLECTION_DEPTH);
}
