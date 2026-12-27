import type { MediaTaskStatus, TaskBoard, TaskCard } from "./types";

/** Colunas do quadro, na ordem. Cancelada não tem coluna. */
export const BOARD_COLUMNS: MediaTaskStatus[] = [
  "TODO",
  "IN_PROGRESS",
  "IN_APPROVAL",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PUBLISHED",
];

/** Destinos que a coordenação alcança de qualquer coluna, com motivo. */
const FORCED: MediaTaskStatus[] = ["IN_APPROVAL", "CHANGES_REQUESTED", "APPROVED"];

/** O cartão já no lugar novo, antes de a API responder. `null` = topo; âncora que não está na coluna = fim. */
export function moveCardLocally(
  board: TaskBoard,
  cardId: string,
  toStatus: MediaTaskStatus,
  afterTaskId: string | null,
): TaskBoard {
  const card = board.columns.flatMap((c) => c.cards).find((c) => c.id === cardId);
  if (!card) return board;
  return {
    columns: board.columns.map((column) => {
      const left = column.status === card.status;
      const entered = column.status === toStatus;
      if (!left && !entered) return column;
      const cards = column.cards.filter((c) => c.id !== cardId);
      if (entered) {
        const anchor = cards.findIndex((c) => c.id === afterTaskId);
        const index = afterTaskId === null ? 0 : anchor === -1 ? cards.length : anchor + 1;
        cards.splice(index, 0, { ...card, status: toStatus });
      }
      return { ...column, cards, total: column.total - Number(left) + Number(entered) };
    }),
  };
}

/**
 * Colunas em que o cartão pode ser solto, na ordem do quadro. Espelha a tabela de movimentos da API, que é quem
 * decide: aqui não se sabe se o tipo da peça tem aprovadores.
 */
export function allowedTargets(
  card: Pick<TaskCard, "status" | "canAct">,
  access: { isTeam: boolean; isAdmin: boolean },
): MediaTaskStatus[] {
  if (!card.canAct) return [];
  const { status: from } = card;
  const seesAll = access.isTeam || access.isAdmin;
  return BOARD_COLUMNS.filter((to) => {
    if (to === from) return to !== "PUBLISHED"; // reordenar; "Publicado" segue a data
    if ((from === "TODO" && to === "IN_PROGRESS") || (from === "IN_PROGRESS" && to === "TODO")) return true;
    if (seesAll && from === "IN_PROGRESS" && to === "APPROVED") return true;
    if (seesAll && from === "APPROVED" && to === "PUBLISHED") return true;
    return access.isAdmin && FORCED.includes(to);
  });
}

/** Movimento à força: o motivo é pedido antes de chamar a API. */
export function needsReasonUpFront(from: MediaTaskStatus, to: MediaTaskStatus): boolean {
  if (from === to) return false;
  if (to === "APPROVED") return from !== "IN_PROGRESS" && from !== "PUBLISHED";
  return FORCED.includes(to);
}

/** Um quadro vindo da API não pode trocar os cartões de lugar no meio de um arraste nem de um movimento sem resposta. */
export function canApplyServerBoard(state: { dragging: boolean; pendingMoves: number }): boolean {
  return !state.dragging && state.pendingMoves === 0;
}

/** Depois de qual cartão o arrastado cai: `overId` é o cartão sob o ponteiro (`null` = área vazia, vai para o fim). */
export function dropAnchor(columnIds: string[], cardId: string, overId: string | null, below: boolean): string | null {
  const others = columnIds.filter((id) => id !== cardId);
  if (overId === null) return others.at(-1) ?? null;
  if (overId === cardId) return columnIds[columnIds.indexOf(cardId) - 1] ?? null;
  return below ? overId : (others[others.indexOf(overId) - 1] ?? null);
}
