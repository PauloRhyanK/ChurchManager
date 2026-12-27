import { ChevronLeft, ChevronRight, Droplets, Eye, ImageIcon, Star, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/kit";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { EXCLUSION_LABEL } from "../labels";
import type { AlbumExclusion, AlbumPhoto } from "../types";
import { keyOp, type CurationOp } from "./curation-state";
import { ReasonMenu } from "./ReasonMenu";

export interface PhotoViewerProps {
  photos: AlbumPhoto[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  canCurate: boolean;
  onOp: (op: CurationOp) => void;
  /** Motivo que o `X` repete; sem ele, pergunta. */
  lastReason?: AlbumExclusion | null;
  /** Atalho `Z` e botão de desfazer. */
  onUndo?: () => void;
}

const DARK_BUTTON = "text-white hover:bg-white/20 hover:text-white";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Foto em tela cheia. Setas trocam de foto; `D` destaque, `X` fora da oferta, `Z` desfaz, `M` marca d'água. */
export function PhotoViewer({ photos, index, onIndex, onClose, canCurate, onOp, lastReason = null, onUndo }: PhotoViewerProps) {
  const [marked, setMarked] = useState(false);
  const [askReason, setAskReason] = useState(false);
  const photo = photos[index];

  const go = (step: number) => {
    const next = index + step;
    if (next >= 0 && next < photos.length) onIndex(next);
  };
  const press = (key: "D" | "X") => {
    if (!canCurate || !photo) return;
    const op = keyOp(key, photo, lastReason);
    if (op === "ASK_REASON") setAskReason(true);
    else onOp(op);
  };

  const onKey = (e: KeyboardEvent) => {
    // Com o menu de motivos aberto, as teclas são dele.
    if (askReason || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    if (key === "ArrowLeft") go(-1);
    else if (key === "ArrowRight") go(1);
    else if (e.repeat) return;
    else if (key === "D" || key === "X") press(key);
    else if (key === "Z" && canCurate) onUndo?.();
    else if (key === "M") setMarked((m) => !m);
    else return;
    e.preventDefault();
  };
  const handler = useRef(onKey);
  useEffect(() => {
    handler.current = onKey;
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => handler.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  if (!photo) return null;
  const urlOf = (p: AlbumPhoto | undefined) => (marked ? p?.watermarkUrl : p?.asset.urls.web) ?? null;
  const src = urlOf(photo);
  const neighbours = [urlOf(photos[index - 1]), urlOf(photos[index + 1])].filter((u): u is string => u !== null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="left-0 top-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 border-0 bg-black p-0 text-white sm:rounded-none"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="flex h-14 flex-none items-center gap-2 pl-4 pr-12">
          <DialogTitle className="min-w-0 truncate text-sm font-medium">{photo.asset.title}</DialogTitle>
          <DialogDescription className="flex-none text-xs tabular-nums text-white/70">
            {index + 1} de {photos.length}
          </DialogDescription>
        </div>
        <div className="relative min-h-0 flex-1">
          {src ? (
            <img key={src} src={src} alt={photo.asset.title} className="h-full w-full object-contain" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-white/70">
              <ImageIcon className="h-10 w-10" aria-hidden="true" />
              <p className="text-sm">{marked ? "Sem prévia com marca d'água" : "Sem prévia"}</p>
            </div>
          )}
          <IconButton
            icon={ChevronLeft}
            label="Foto anterior"
            tooltipSide="right"
            disabled={index <= 0}
            onClick={() => go(-1)}
            className={cn(DARK_BUTTON, "absolute left-2 top-1/2 h-11 w-11 -translate-y-1/2 bg-black/40")}
          />
          <IconButton
            icon={ChevronRight}
            label="Próxima foto"
            tooltipSide="left"
            disabled={index >= photos.length - 1}
            onClick={() => go(1)}
            className={cn(DARK_BUTTON, "absolute right-2 top-1/2 h-11 w-11 -translate-y-1/2 bg-black/40")}
          />
        </div>
        <div className="flex min-h-14 flex-none flex-wrap items-center justify-center gap-1 px-2 py-2">
          {canCurate && (
            <>
              <IconButton
                icon={Star}
                label={photo.highlight ? "Tirar destaque (D)" : "Destaque (D)"}
                aria-pressed={photo.highlight}
                onClick={() => press("D")}
                className={cn(DARK_BUTTON, photo.highlight && "text-amber-300 hover:text-amber-300 [&_svg]:fill-current")}
              />
              {photo.excluded ? (
                <IconButton
                  icon={Eye}
                  label="Voltar à oferta (X)"
                  onClick={() => press("X")}
                  className={cn(DARK_BUTTON, "text-amber-300 hover:text-amber-300")}
                />
              ) : (
                <ReasonMenu
                  open={askReason}
                  onOpenChange={setAskReason}
                  className={DARK_BUTTON}
                  onPick={(reason) => onOp({ action: "EXCLUDE", ids: [photo.id], reason })}
                />
              )}
              {onUndo && <IconButton icon={Undo2} label="Desfazer (Z)" onClick={onUndo} className={DARK_BUTTON} />}
            </>
          )}
          <IconButton
            icon={Droplets}
            label={marked ? "Ver sem marca d'água (M)" : "Ver como o membro vai ver (M)"}
            aria-pressed={marked}
            onClick={() => setMarked((m) => !m)}
            className={cn(DARK_BUTTON, marked && "bg-white/20")}
          />
          {photo.excluded && (
            <span className="ml-2 text-xs text-white/70">
              Fora da oferta{photo.excludeReason && `: ${EXCLUSION_LABEL[photo.excludeReason]}`}
            </span>
          )}
        </div>
        {/* As vizinhas já carregadas: a seta troca sem espera. */}
        <div className="hidden" aria-hidden="true">
          {neighbours.map((url) => (
            <img key={url} src={url} alt="" />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
