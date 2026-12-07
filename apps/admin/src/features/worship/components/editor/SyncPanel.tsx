import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AudioLines, Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api";
import { fetchSongSync, requestSongSync, type SyncJob, type SyncStatus } from "../../api/worship-api";

interface SyncPanelProps {
  songId: string;
  hasAudio: boolean;
  /** Salva o que estiver pendente antes de pedir (o servidor lê a música salva). */
  saveNow: () => Promise<boolean>;
  /** Chamado uma vez por job concluído que o painel vê (ao terminar ou ao abrir já concluído); quem recebe decide se há o que juntar. */
  onDone: (finishedAt: string | null) => void;
}

const POLL_MS = 5000;
const RUNNING: SyncStatus[] = ["QUEUED", "TRANSCRIBING", "ALIGNING"];

const statusText = (job: SyncJob): string => {
  switch (job.status) {
    case "QUEUED":
      return "Na fila";
    case "TRANSCRIBING":
      return "Transcrevendo…";
    case "ALIGNING":
      return "Alinhando…";
    case "DONE":
      return `Tempos sugeridos: ${job.matchedSlides ?? 0} de ${job.totalSlides ?? 0} slides`;
    case "FAILED":
      return `Falhou: ${job.error ?? "erro desconhecido"}`;
  }
};

/** Pede ao servidor para sincronizar a letra com o áudio-guia e acompanha o andamento. */
export function SyncPanel({ songId, hasAudio, saveNow, onDone }: SyncPanelProps) {
  const queryClient = useQueryClient();
  const queryKey = ["worship", "song-sync", songId];
  const query = useQuery({
    queryKey,
    queryFn: () => fetchSongSync(songId),
    refetchInterval: (q) => {
      const status = q.state.data?.job?.status;
      return status && RUNNING.includes(status) ? POLL_MS : false;
    },
  });

  const job = query.data?.job ?? null;
  const enabled = query.data?.enabled ?? false;
  const running = !!job && RUNNING.includes(job.status);

  // Uma vez por job concluído, inclusive o que já estava pronto ao abrir: o editor compara com o que carregou.
  const notified = useRef<string | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    if (job?.status === "DONE" && notified.current !== job.id) {
      notified.current = job.id;
      onDoneRef.current(job.finishedAt);
    }
  }, [job]);

  const request = useMutation({
    mutationFn: async () => {
      if (!(await saveNow())) throw new Error("Não foi possível salvar a música antes de sincronizar.");
      return requestSongSync(songId);
    },
    onSuccess: (created) => queryClient.setQueryData(queryKey, { enabled: true, job: created }),
  });

  const reason = !hasAudio ? "Envie o áudio-guia primeiro" : !enabled && query.data ? "Sincronização indisponível neste ambiente" : null;
  const busy = running || request.isPending;

  return (
    <section aria-label="Sincronizar com o áudio" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
      <div className="flex items-center gap-2">
        <AudioLines className="h-4 w-4 text-primary" aria-hidden="true" />
        <h3 className="font-semibold">Sincronizar com o áudio</h3>
      </div>
      <p className="text-[13px] text-muted-foreground">
        Escuta o áudio-guia e sugere o tempo de cada slide. Só preenche slides sem tempo ou já sincronizados; o que você marcou à mão fica como está.
      </p>
      {job && (
        <p
          role="status"
          className={`flex items-center gap-2 text-sm ${job.status === "FAILED" ? "text-destructive" : ""}`}
        >
          {running && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {statusText(job)}
        </p>
      )}
      {request.error && <p className="text-sm text-destructive">{getApiErrorMessage(request.error)}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" className="gap-2" disabled={!!reason || busy || query.isPending} onClick={() => request.mutate()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <AudioLines className="h-4 w-4" />}
          {job?.status === "FAILED" ? "Tentar de novo" : "Sincronizar com o áudio"}
        </Button>
        {reason && <span className="text-[12px] text-muted-foreground">{reason}</span>}
      </div>
    </section>
  );
}
