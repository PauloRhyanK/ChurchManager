import { AudioLines, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api";
import type { SyncJob } from "../../api/worship-api";
import type { SongSync } from "../../hooks/use-song-sync";

interface SyncPanelProps {
  /** Estado da sincronização, que o editor acompanha em qualquer passo (`useSongSync`). */
  sync: SongSync;
  hasAudio: boolean;
}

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

/** Mostra a sincronização da letra com o áudio-guia e deixa pedir uma nova. */
export function SyncPanel({ sync, hasAudio }: SyncPanelProps) {
  const { job, enabled, running } = sync;
  const reason = !hasAudio ? "Envie o áudio-guia primeiro" : !enabled && !sync.loading ? "Sincronização indisponível neste ambiente" : null;
  const busy = running || sync.requesting;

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
      {!!sync.requestError && <p className="text-sm text-destructive">{getApiErrorMessage(sync.requestError)}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" className="gap-2" disabled={!!reason || busy || sync.loading} onClick={sync.request}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <AudioLines className="h-4 w-4" />}
          {job?.status === "FAILED" ? "Tentar de novo" : "Sincronizar com o áudio"}
        </Button>
        {reason && <span className="text-[12px] text-muted-foreground">{reason}</span>}
      </div>
    </section>
  );
}
