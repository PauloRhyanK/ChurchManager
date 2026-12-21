import { useEffect, useRef, useState, type DragEvent } from "react";
import { ListX, RotateCcw, Upload, WifiOff, X } from "lucide-react";
import { IconButton, StatusBadge, statusProps, type StatusMap } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { MediaUploadItem } from "./upload-client";
import { useMediaUpload, type UseMediaUploadOptions } from "./useMediaUpload";

const UPLOAD_STATES: StatusMap<MediaUploadItem["state"]> = {
  queued: { label: "Na fila", tone: "neutral" },
  uploading: { label: "Enviando", tone: "info" },
  paused: { label: "Pausado", tone: "warning" },
  processing: { label: "Processando", tone: "info" },
  done: { label: "Pronto", tone: "success" },
  failed: { label: "Falhou", tone: "danger" },
  canceled: { label: "Cancelado", tone: "neutral" },
};

const CANCELABLE: MediaUploadItem["state"][] = ["queued", "uploading", "paused", "failed"];

export interface MediaUploaderProps {
  /** Rota-base do envio (`MEDIA_BASE` no painel). */
  baseUrl: string;
  options?: UseMediaUploadOptions;
  /** Atributo `accept` do seletor de arquivos. */
  accept?: string;
  disabled?: boolean;
  className?: string;
  /** Avisa quando passa a ter (ou deixa de ter) envio em curso: na fila, enviando ou pausado. */
  onBusyChange?: (busy: boolean) => void;
}

/** Área de soltar e seletor múltiplo, com a lista do que está sendo enviado. */
export function MediaUploader({ baseUrl, options, accept, disabled, className, onBusyChange }: MediaUploaderProps) {
  const { items, add, cancel, retry, clearFinished, online, busy } = useMediaUpload(baseUrl, options);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const hasFinished = items.some((i) => i.state === "done" || i.state === "canceled");
  const busyChange = useRef(onBusyChange);
  busyChange.current = onBusyChange;

  useEffect(() => {
    busyChange.current?.(busy);
    if (!busy) return;
    // Fechar ou recarregar a aba no meio do envio interrompe o que falta: o navegador pergunta antes.
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [busy]);

  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (disabled) return;
    e.preventDefault();
    setDragging(true);
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) add(files);
  };

  return (
    <div className={cn("space-y-4", className)}>
      <section
        aria-label="Soltar arquivos"
        onDragOver={onDragOver}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-card px-6 py-10 text-center transition-colors",
          dragging && "border-primary bg-primary/5",
          disabled && "opacity-60",
        )}
      >
        <Button type="button" onClick={() => inputRef.current?.click()} disabled={disabled}>
          <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
          Enviar arquivos
        </Button>
        <p className="text-xs text-muted-foreground">ou solte aqui</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={accept}
          disabled={disabled}
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) add(files);
          }}
        />
      </section>

      {!online && (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          <WifiOff className="h-4 w-4 flex-none" aria-hidden="true" />
          Sem conexão. O envio continua quando a rede voltar.
        </p>
      )}

      {items.length > 0 && (
        <div className="rounded-xl border bg-card">
          {hasFinished && (
            <div className="flex justify-end border-b px-2 py-1">
              <IconButton icon={ListX} label="Limpar concluídos" onClick={clearFinished} />
            </div>
          )}
          <ul className="divide-y">
            {items.map((item) => (
              <li key={item.localId} className="flex items-center gap-3 px-4 py-3">
                {item.thumbUrl ? (
                  <img src={item.thumbUrl} alt="" className="h-10 w-10 flex-none rounded object-cover" />
                ) : (
                  <span className="h-10 w-10 flex-none rounded bg-muted" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium" title={item.name}>
                      {item.name}
                    </p>
                    <StatusBadge {...statusProps(UPLOAD_STATES, item.state)} />
                  </div>
                  {item.state === "failed" ? (
                    item.error && <p className="text-xs text-destructive">{item.error}</p>
                  ) : (
                    item.state !== "canceled" && (
                      <Progress value={item.progress} className="h-1.5" aria-label={`Progresso de ${item.name}`} />
                    )
                  )}
                </div>
                <div className="flex flex-none items-center">
                  {item.state === "failed" && <IconButton icon={RotateCcw} label="Tentar de novo" onClick={() => retry(item.localId)} />}
                  {CANCELABLE.includes(item.state) && <IconButton icon={X} label="Cancelar envio" onClick={() => cancel(item.localId)} />}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
