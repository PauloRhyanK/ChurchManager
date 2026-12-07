import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { fetchSongSync, requestSongSync, type SyncJob, type SyncStatus } from "../api/worship-api";

const POLL_MS = 5000;
export const SYNC_RUNNING: SyncStatus[] = ["QUEUED", "TRANSCRIBING", "ALIGNING"];

interface UseSongSyncOptions {
  /** Só acompanha quem pode editar (quem não pode não vê o painel nem junta tempos). */
  active: boolean;
  /** Salva o que estiver pendente antes de pedir (o servidor lê a música salva). */
  saveNow: () => Promise<boolean>;
  /** Uma vez por job concluído (ao terminar ou ao abrir já concluído); quem recebe junta os tempos. */
  onDone: (jobId: string) => void;
}

export interface SongSync {
  job: SyncJob | null;
  /** O servidor tem transcritor configurado. */
  enabled: boolean;
  running: boolean;
  /** A primeira leitura ainda não voltou. */
  loading: boolean;
  request: () => void;
  requesting: boolean;
  requestError: unknown;
  /** Relê o job (por exemplo, depois de trocar o áudio, que enfileira uma sincronização). */
  refresh: () => void;
}

/**
 * Acompanha a sincronização da música em qualquer passo do editor: uma só consulta,
 * que repete enquanto o job anda, e avisa `onDone` uma vez por id de job concluído.
 */
export function useSongSync(songId: string, { active, saveNow, onDone }: UseSongSyncOptions): SongSync {
  const queryClient = useQueryClient();
  const queryKey = ["worship", "song-sync", songId];
  const query = useQuery({
    queryKey,
    queryFn: () => fetchSongSync(songId),
    enabled: active && !!songId,
    refetchInterval: (q) => {
      const status = q.state.data?.job?.status;
      return status && SYNC_RUNNING.includes(status) ? POLL_MS : false;
    },
  });

  const job = query.data?.job ?? null;

  const notified = useRef<string | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    if (job?.status === "DONE" && notified.current !== job.id) {
      notified.current = job.id;
      onDoneRef.current(job.id);
    }
  }, [job]);

  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  const mutation = useMutation({
    mutationFn: async () => {
      if (!(await saveNowRef.current())) throw new Error("Não foi possível salvar a música antes de sincronizar.");
      return requestSongSync(songId);
    },
    onSuccess: (created) => queryClient.setQueryData(["worship", "song-sync", songId], { enabled: true, job: created }),
  });

  const { mutate } = mutation;
  const request = useCallback(() => mutate(), [mutate]);
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ["worship", "song-sync", songId] }),
    [queryClient, songId],
  );

  return {
    job,
    enabled: query.data?.enabled ?? false,
    running: !!job && SYNC_RUNNING.includes(job.status),
    loading: query.isPending,
    request,
    requesting: mutation.isPending,
    requestError: mutation.error,
    refresh,
  };
}
