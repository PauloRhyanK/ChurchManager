import { useState } from "react";
import { FileText, Lock, Maximize2 } from "lucide-react";
import { IconButton, StatusBadge, statusProps } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { MEDIA_KIND_LABELS, MEDIA_STATUS } from "../labels";
import type { MediaAsset } from "../types";
import { KIND_ICONS } from "./kind-icons";
import { formatDuration } from "./library-rules";

export interface AssetCardProps {
  asset: MediaAsset;
  selected: boolean;
  /** Clique no cartão ou na caixa: marca ou desmarca; `shift` marca o intervalo. */
  onToggle: (shift: boolean) => void;
  /**
   * Uso `RESTRICTED`: cadeado para todos, inclusive a coordenação. Quem pode abrir a versão web e o
   * original (`canOpenFull`) é decidido no detalhe e no baixar, não aqui.
   */
  restricted: boolean;
  onOpen?: () => void;
}

/** Miniatura quadrada do acervo: tipo, cadeado se restrito, duração se vídeo. Clique marca; duplo clique abre. */
export function AssetCard({ asset, selected, onToggle, restricted, onOpen }: AssetCardProps) {
  const [broken, setBroken] = useState(false);
  const KindIcon = KIND_ICONS[asset.kind] ?? FileText;
  const thumb = !broken ? asset.urls.thumb : null;

  return (
    <div
      onClick={(e) => onToggle(e.shiftKey)}
      onDoubleClick={onOpen}
      className={cn(
        "group relative aspect-square cursor-pointer select-none overflow-hidden rounded-lg border bg-muted",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
    >
      {thumb ? (
        <img src={thumb} alt={asset.title} loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
          <KindIcon className="h-10 w-10" aria-hidden="true" />
        </div>
      )}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between p-2">
        <Checkbox
          checked={selected}
          onClick={(e) => {
            e.stopPropagation();
            onToggle(e.shiftKey);
          }}
          aria-label={`Selecionar ${asset.title}`}
          className="border-white bg-black/30 shadow data-[state=checked]:border-primary"
        />
        <div className="flex items-center gap-1">
          {asset.status !== "ACTIVE" && <StatusBadge {...statusProps(MEDIA_STATUS, asset.status)} />}
          {restricted && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  tabIndex={0}
                  role="img"
                  aria-label="Restrito à coordenação"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </TooltipTrigger>
              <TooltipContent>Restrito à coordenação</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-6 text-white">
        <KindIcon className="h-3.5 w-3.5 flex-none" role="img" aria-label={MEDIA_KIND_LABELS[asset.kind]} />
        <span className="min-w-0 flex-1 truncate text-xs" title={asset.title}>
          {asset.title}
        </span>
        {asset.kind === "VIDEO" && asset.durationSeconds != null && (
          <span className="flex-none text-xs tabular-nums">{formatDuration(asset.durationSeconds)}</span>
        )}
        {onOpen && (
          <IconButton
            icon={Maximize2}
            label="Abrir"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className="h-7 w-7 flex-none text-white hover:bg-white/20 hover:text-white"
          />
        )}
      </div>
    </div>
  );
}
