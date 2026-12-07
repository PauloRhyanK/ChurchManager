import type { WorshipRow } from "./document";

/**
 * Junta os tempos que a sincronização gravou no servidor com o documento local,
 * sem perder edições locais: só entram os tempos de slides (linhas) que aqui estão
 * sem tempo ou com tempo de origem SYNC. Marcação MANUAL ou da IA nunca é trocada.
 * Devolve o mesmo array quando nada muda.
 */
export function mergeSyncedTimes(local: WorshipRow[], server: WorshipRow[]): WorshipRow[] {
  const byId = new Map(server.map((r) => [r.id, r]));
  let changed = false;
  const next = local.map((row) => {
    const remote = byId.get(row.id);
    if (!remote || remote.time === null || remote.time === undefined) return row;
    const open = row.time === null || row.time === undefined || row.timeSource === "SYNC";
    if (!open) return row;
    if (row.time === remote.time && row.timeSource === remote.timeSource) return row;
    changed = true;
    return { ...row, time: remote.time, timeSource: remote.timeSource };
  });
  return changed ? next : local;
}

/** A sincronização terminou depois de o editor carregar/adotar a música do servidor. */
export function syncMergeDue(finishedAt: string | null, loadedAt: number): boolean {
  if (!finishedAt) return false;
  const t = Date.parse(finishedAt);
  return Number.isFinite(t) && t > loadedAt;
}
