import { Eye, Star, StarOff, Trash2, X } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, IconButton } from "@/components/kit";
import { photoCount } from "../labels";
import type { AlbumExclusion, AlbumPhoto } from "../types";
import type { CurationOp } from "./curation-state";
import { ReasonMenu } from "./ReasonMenu";

/** Limite da API por lote. */
const MAX_BATCH = 200;

export interface SelectionBarProps {
  selection: AlbumPhoto[];
  onClear: () => void;
  onOp: (op: CurationOp) => void;
  /** Sem ele, não há como apagar. */
  onDelete?: (ids: string[]) => Promise<void>;
  canHighlight: boolean;
  /** Só tirar o destaque: decidindo um pedido de retirada. */
  canUnhighlight?: boolean;
  /** Encerrado, não há oferta para onde voltar. */
  offerOver?: boolean;
}

/** Ações sobre as fotos marcadas, em ícones com dica. */
export function SelectionBar({ selection, onClear, onOp, onDelete, canHighlight, canUnhighlight = canHighlight, offerOver = false }: SelectionBarProps) {
  const [confirming, setConfirming] = useState(false);
  const count = selection.length;
  if (count === 0) return null;

  const ids = selection.map((p) => p.id);
  const over = count > MAX_BATCH;
  const allHighlights = selection.every((p) => p.highlight);
  const excluded = selection.some((p) => p.excluded);
  const requested = selection.some((p) => p.removalRequest);
  const run = (action: CurationOp["action"], reason?: AlbumExclusion) => onOp({ action, ids, ...(reason && { reason }) });

  return (
    <div
      role="toolbar"
      aria-label="Ações das fotos selecionadas"
      className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center rounded-xl border bg-background/95 px-2 py-1.5 shadow-lg sm:gap-1 sm:px-3 backdrop-blur"
    >
      <span className="px-1 text-sm font-medium tabular-nums" aria-live="polite">
        {count === 1 ? "1 selecionada" : `${count.toLocaleString("pt-BR")} selecionadas`}
        {over && <span className="font-normal text-muted-foreground"> · até {MAX_BATCH} por vez</span>}
      </span>
      <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
      {canUnhighlight && allHighlights ? (
        <IconButton icon={StarOff} label="Tirar destaque" disabled={over} onClick={() => run("UNHIGHLIGHT")} />
      ) : canHighlight ? (
        <IconButton icon={Star} label="Destaque" disabled={over} onClick={() => run("HIGHLIGHT")} />
      ) : null}
      <ReasonMenu disabled={over} onPick={(reason) => run("EXCLUDE", reason)} />
      <IconButton
        icon={Eye}
        label={!offerOver && excluded ? "Voltar à oferta" : requested ? "Dispensar o pedido" : "Voltar à oferta"}
        disabled={over || !(excluded || requested)}
        onClick={() => run("RESTORE")}
      />
      {onDelete && (
        <IconButton
          icon={Trash2}
          label="Apagar"
          disabled={over}
          className="text-destructive hover:text-destructive"
          onClick={() => setConfirming(true)}
        />
      )}
      <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
      <IconButton icon={X} label="Limpar seleção" onClick={onClear} />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Apagar ${photoCount(count)}?`}
        description="O original também é apagado. Não tem volta."
        confirmLabel="Apagar"
        destructive
        onConfirm={() => onDelete?.(ids)}
      />
    </div>
  );
}
