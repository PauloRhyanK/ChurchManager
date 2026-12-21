export const MAX_COLLECTION_DEPTH = 4;

export type TreeRow = { id: string; parentId: string | null };

/** Nível da coleção na árvore (raiz = 1). */
export function depthOf(rows: TreeRow[], id: string): number {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let depth = 0;
  let current = byId.get(id);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return depth;
}

/** Ids da coleção e de todas as descendentes (inclui o próprio). */
export function descendantIds(rows: TreeRow[], id: string): string[] {
  const result = [id];
  for (let i = 0; i < result.length; i += 1) {
    for (const r of rows) if (r.parentId === result[i] && !result.includes(r.id)) result.push(r.id);
  }
  return result;
}

/** Altura da subárvore que começa na coleção (folha = 1). */
export function subtreeHeight(rows: TreeRow[], id: string): number {
  const children = rows.filter((r) => r.parentId === id);
  return 1 + children.reduce((max, c) => Math.max(max, subtreeHeight(rows, c.id)), 0);
}

/** O que impede mover `id` para baixo de `newParentId` (`null` = raiz). */
export function moveProblem(rows: TreeRow[], id: string, newParentId: string | null): 'CYCLE' | 'TOO_DEEP' | null {
  if (newParentId === null) return null;
  if (descendantIds(rows, id).includes(newParentId)) return 'CYCLE';
  if (depthOf(rows, newParentId) + subtreeHeight(rows, id) > MAX_COLLECTION_DEPTH) return 'TOO_DEEP';
  return null;
}
