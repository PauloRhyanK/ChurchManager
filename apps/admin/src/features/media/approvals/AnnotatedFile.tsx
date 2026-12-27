import { Download, FileText, Loader2, MessageSquarePlus } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { formatInstant, pointFromClick } from "./approval-helpers";
import type { AnnotationTarget, FileMedia, NewAnnotation } from "./types";

const BODY_MAX = 1000;

export interface ViewableFile {
  id: string;
  label: string | null;
  media: FileMedia;
  url: string | null;
  width: number | null;
  height: number | null;
}
export interface AnnotationMark {
  id: string;
  posX: number | null;
  posY: number | null;
  timeSeconds: number | null;
}
/** Comentário escolhido; um objeto novo a cada clique, para o mesmo comentário levar o player de volta. */
export type AnnotationFocus = { id: string } | null;

interface AnnotatedFileProps {
  file: ViewableFile;
  /** Na ordem da lista: a posição dá o número do ponto. */
  annotations: AnnotationMark[];
  canAnnotate: boolean;
  /** Rejeita com o motivo; o texto digitado fica no campo. */
  onAdd: (a: NewAnnotation) => Promise<void>;
  /** `confirm`: o toque só põe o ponto, e "Comentar aqui" abre o texto. */
  pointMode?: "tap" | "confirm";
  focus?: AnnotationFocus;
  onFocus?: (id: string) => void;
  /** O endereço do arquivo venceu: quem chama relê os dados. */
  onExpired?: () => void;
}

/** Um arquivo da versão com os comentários por cima: ponto na imagem, instante no vídeo, ou o arquivo todo. */
export function AnnotatedFile({ file, annotations, canAnnotate, onAdd, pointMode = "tap", focus, onFocus, onExpired }: AnnotatedFileProps) {
  const [draft, setDraft] = useState<AnnotationTarget | null>(null);
  const [writing, setWriting] = useState(false);
  const player = useRef<HTMLMediaElement>(null);
  const held = useHeldUrl(file.url, onExpired);
  const { onError, onLoaded } = held;
  // O de baixar não toca nem carrega aqui: vale sempre o mais novo.
  const url = file.media === "FILE" ? file.url : held.url;
  const name = file.label ?? "Arquivo";

  useEffect(() => {
    const at = focus && annotations.find((a) => a.id === focus.id)?.timeSeconds;
    if (at == null || !player.current) return;
    player.current.currentTime = at;
    player.current.pause();
    // Só o clique leva o player: a lista relida não pode mexer nele.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  function write(target: AnnotationTarget) {
    setDraft(target);
    setWriting(true);
  }
  function close() {
    setDraft(null);
    setWriting(false);
  }
  const isPlayer = file.media === "VIDEO" || file.media === "AUDIO";
  const point = draft?.posX !== undefined && draft.posY !== undefined ? { posX: draft.posX, posY: draft.posY } : null;

  return (
    <div className="space-y-3">
      {file.media === "IMAGE" && url && (
        <div className="relative mx-auto w-fit max-w-full">
          <img
            src={url}
            alt={name}
            width={file.width ?? undefined}
            height={file.height ?? undefined}
            className={cn("h-auto max-h-[75vh] w-auto max-w-full rounded-lg border bg-muted object-contain", canAnnotate && "cursor-crosshair")}
            onError={onError}
            onLoad={onLoaded}
            onClick={(e) => {
              if (!canAnnotate) return;
              const target = pointFromClick(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
              setDraft(target);
              if (pointMode === "tap") setWriting(true);
            }}
          />
          {annotations.map(
            (a, i) =>
              a.posX !== null &&
              a.posY !== null && (
                <button
                  key={a.id}
                  type="button"
                  aria-label={`Comentário ${i + 1}`}
                  onClick={() => onFocus?.(a.id)}
                  style={{ left: `${a.posX * 100}%`, top: `${a.posY * 100}%` }}
                  className={cn(
                    "absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-primary text-xs font-semibold text-primary-foreground shadow",
                    focus?.id === a.id && "ring-4 ring-primary/40",
                  )}
                >
                  {i + 1}
                </button>
              ),
          )}
          {point && (
            <span
              aria-hidden="true"
              style={{ left: `${point.posX * 100}%`, top: `${point.posY * 100}%` }}
              className="pointer-events-none absolute h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-destructive shadow"
            />
          )}
        </div>
      )}
      {file.media === "VIDEO" && url && (
        <video
          ref={player as React.RefObject<HTMLVideoElement>}
          src={url}
          aria-label={name}
          controls
          playsInline
          preload="metadata"
          className="max-h-[75vh] w-full rounded-lg border bg-black"
          onError={onError}
          onLoadedData={onLoaded}
        />
      )}
      {file.media === "AUDIO" && url && (
        <audio
          ref={player as React.RefObject<HTMLAudioElement>}
          src={url}
          aria-label={name}
          controls
          preload="metadata"
          className="w-full"
          onError={onError}
          onLoadedData={onLoaded}
        />
      )}
      {(file.media === "FILE" || !url) && (
        <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted p-8 text-sm text-muted-foreground">
          <FileText className="h-10 w-10" aria-hidden="true" />
          <p className="max-w-full break-words text-center">{name}</p>
          {file.media === "FILE" && url ? (
            <Button asChild variant="outline">
              <a href={url} rel="noopener noreferrer">
                <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                Baixar
              </a>
            </Button>
          ) : (
            <p>O arquivo ainda está sendo preparado. Volte em alguns minutos.</p>
          )}
        </div>
      )}

      {canAnnotate && writing && draft && <Composer key={JSON.stringify(draft)} target={draft} onAdd={onAdd} onClose={close} />}
      {canAnnotate && !writing && (
        <div className="flex flex-wrap items-center gap-2">
          {isPlayer && url && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                player.current?.pause();
                write({ timeSeconds: Math.round((player.current?.currentTime ?? 0) * 10) / 10 });
              }}
            >
              <MessageSquarePlus className="mr-2 h-4 w-4" aria-hidden="true" />
              Comentar neste instante
            </Button>
          )}
          {point && (
            <Button type="button" size="sm" onClick={() => write(point)}>
              Comentar aqui
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => write({})}>
            Comentário geral
          </Button>
          {file.media === "IMAGE" && url && <span className="text-xs text-muted-foreground">Toque na imagem para marcar um ponto.</span>}
        </div>
      )}
    </div>
  );
}

function Composer({ target, onAdd, onClose }: { target: AnnotationTarget; onAdd: AnnotatedFileProps["onAdd"]; onClose: () => void }) {
  const id = useId();
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  // O foco sozinho deixa a caixa atrás do rodapé fixo da página pública; a margem abaixo conta com ele.
  useEffect(() => {
    form.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const place =
    target.timeSeconds !== undefined ? `Em ${formatInstant(target.timeSeconds)}` : target.posX !== undefined ? "No ponto marcado" : "Sobre o arquivo todo";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onAdd({ ...target, body: body.trim() });
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err));
      setSaving(false);
    }
  }

  return (
    <form ref={form} onSubmit={(e) => void submit(e)} className="scroll-mb-28 space-y-2 rounded-lg border bg-card p-3">
      <label htmlFor={id} className="text-sm font-medium">
        Comentário
      </label>
      <p className="text-xs text-muted-foreground">{place}</p>
      <Textarea id={id} autoFocus rows={3} maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={!body.trim() || saving}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Comentar
        </Button>
      </div>
    </form>
  );
}

/**
 * Segura o primeiro endereço do arquivo: cada releitura assina outro, e trocar o `src` faria o vídeo recomeçar.
 * Só troca quando o atual falha (venceu); sem um mais novo em mãos, pede um, uma vez por falha.
 */
function useHeldUrl(latest: string | null, onExpired?: () => void) {
  const [held, setHeld] = useState(latest);
  const [failed, setFailed] = useState(false);
  const asked = useRef(false);
  if (latest && latest !== held && (failed || held === null)) {
    setHeld(latest);
    setFailed(false);
  }
  return {
    url: held,
    onError: () => {
      setFailed(true);
      if (asked.current) return;
      asked.current = true;
      onExpired?.();
    },
    onLoaded: () => {
      asked.current = false;
    },
  };
}
