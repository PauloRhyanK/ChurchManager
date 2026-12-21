import type { MediaAsset } from "../types";
import type { CollectionNode } from "./types";

/** Arquivos por ação em lote (`POST /assets/batch`). */
export const MAX_BATCH = 200;
/** Arquivos por "baixar vários" (um a um; o pacote zip chega na etapa 8). */
export const MAX_BATCH_DOWNLOAD = 20;
/** Níveis da árvore de coleções (raiz = 1), como na API. */
export const MAX_COLLECTION_DEPTH = 4;

/** Versão web e original: restrito só para a coordenação (`MEDIA_ADMIN` `EDIT`); o resto, para todos. */
export function canOpenFull(asset: Pick<MediaAsset, "usage">, access: { isAdmin: boolean }): boolean {
  return asset.usage !== "RESTRICTED" || access.isAdmin;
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
