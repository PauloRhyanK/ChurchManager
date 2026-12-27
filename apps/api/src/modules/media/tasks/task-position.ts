/** Passo entre cartões da mesma coluna. */
export const POSITION_STEP = 1000;

/**
 * Posição entre dois vizinhos (`null` = não há vizinho daquele lado). `null` na resposta: não há
 * inteiro livre entre eles e a coluna precisa ser renumerada. No topo desce abaixo de zero.
 */
export function positionBetween(prev: number | null, next: number | null): number | null {
  if (prev === null) return next === null ? POSITION_STEP : next - POSITION_STEP;
  if (next === null) return prev + POSITION_STEP;
  const middle = Math.floor((prev + next) / 2);
  return middle > prev && middle < next ? middle : null;
}

/** Coluna inteira renumerada na ordem dada: 1000, 2000, 3000… */
export function renumbered(orderedIds: string[]): { id: string; position: number }[] {
  return orderedIds.map((id, i) => ({ id, position: (i + 1) * POSITION_STEP }));
}
