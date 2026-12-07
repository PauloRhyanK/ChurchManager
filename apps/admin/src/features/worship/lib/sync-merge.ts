import type { WorshipRow } from "./document";

/**
 * Junta os tempos que a sincronização gravou no servidor com o documento local,
 * sem perder edições locais: só entram os tempos de slides (linhas) que aqui estão
 * sem tempo ou com tempo de origem SYNC (inclusive ficar sem tempo, se a nova
 * sincronização o limpou). Marcação MANUAL ou da IA nunca é trocada.
 * Devolve o mesmo array quando nada muda.
 */
export function mergeSyncedTimes(local: WorshipRow[], server: WorshipRow[]): WorshipRow[] {
  const byId = new Map(server.map((r) => [r.id, r]));
  let changed = false;
  const next = local.map((row) => {
    const remote = byId.get(row.id);
    if (!remote) return row;
    if (remote.time === null || remote.time === undefined) {
      // Uma nova sincronização limpou o tempo deste slide: o tempo SYNC daqui ficou velho.
      if (row.timeSource !== "SYNC") return row;
      changed = true;
      const { time: _time, timeSource: _source, ...rest } = row;
      return rest;
    }
    const open = row.time === null || row.time === undefined || row.timeSource === "SYNC";
    if (!open) return row;
    if (row.time === remote.time && row.timeSource === remote.timeSource) return row;
    changed = true;
    return { ...row, time: remote.time, timeSource: remote.timeSource };
  });
  return changed ? next : local;
}

interface SyncMergeDeps {
  /** Ids de job já juntados neste editor (um por montagem da página). */
  done: Set<string>;
  /** Espera um salvamento em voo terminar. */
  settled: () => Promise<void>;
  fetchSaved: () => Promise<WorshipRow[]>;
  getRows: () => WorshipRow[];
  /** Aplica pelo caminho normal de mudança (salva sozinho, dá para desfazer). */
  apply: (rows: WorshipRow[]) => void;
}

/**
 * Junta os tempos de um job concluído, uma vez por id de job. A junção é idempotente
 * contra o servidor, então repetir não machuca; sem comparar relógios.
 * Devolve true se mudou algo. Em erro libera o id (para tentar de novo) e relança.
 */
export async function mergeSyncedJob(jobId: string, deps: SyncMergeDeps): Promise<boolean> {
  if (deps.done.has(jobId)) return false;
  deps.done.add(jobId);
  try {
    await deps.settled();
    const server = await deps.fetchSaved();
    const current = deps.getRows();
    const merged = mergeSyncedTimes(current, server);
    if (merged === current) return false;
    deps.apply(merged);
    return true;
  } catch (err) {
    deps.done.delete(jobId);
    throw err;
  }
}
