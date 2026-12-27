import { AlertTriangle, EyeOff, ImageIcon, Loader2, Maximize2, Star, Users } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import { IconButton } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { EXCLUSION_LABEL, peopleCount } from "../labels";
import type { AlbumPhoto } from "../types";

export const PHOTO_GRID = "grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-7";

export interface PhotoGridProps {
  photos: AlbumPhoto[];
  onOpen: (id: string) => void;
  /** Sem ele, a grade é só leitura e o clique abre. */
  onToggle?: (id: string, shift: boolean) => void;
  selected?: ReadonlySet<string>;
}

/** Grade da curadoria: clique marca, Shift marca o intervalo, duplo clique ou "Abrir" abre. */
export function PhotoGrid({ photos, onOpen, onToggle, selected }: PhotoGridProps) {
  return (
    <div className={PHOTO_GRID}>
      {photos.map((photo) => (
        <PhotoCard key={photo.id} photo={photo} selected={selected?.has(photo.id) ?? false} onOpen={onOpen} onToggle={onToggle} />
      ))}
    </div>
  );
}

interface PhotoCardProps {
  photo: AlbumPhoto;
  selected: boolean;
  onOpen: (id: string) => void;
  onToggle?: (id: string, shift: boolean) => void;
}

const PhotoCard = memo(function PhotoCard({ photo, selected, onOpen, onToggle }: PhotoCardProps) {
  const [broken, setBroken] = useState(false);
  const { id, asset } = photo;
  const failed = asset.status === "FAILED";
  const processing = asset.status === "PROCESSING";
  const thumb = !broken && !failed && !processing ? asset.urls.thumb : null;
  const Placeholder = failed ? AlertTriangle : processing ? Loader2 : ImageIcon;
  const placeholderLabel = failed ? "Falhou" : processing ? "Processando" : "Sem miniatura";

  return (
    <div
      onClick={(e) => (onToggle ? onToggle(id, e.shiftKey) : onOpen(id))}
      onDoubleClick={() => onToggle && onOpen(id)}
      className={cn(
        "relative aspect-square cursor-pointer select-none overflow-hidden rounded-lg border bg-muted",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
    >
      {thumb ? (
        <img
          src={thumb}
          alt={asset.title}
          loading="lazy"
          decoding="async"
          className={cn("h-full w-full object-cover", photo.excluded && "opacity-50")}
          onError={() => setBroken(true)}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
          <Placeholder className={cn("h-8 w-8", processing && "animate-spin")} role="img" aria-label={placeholderLabel} />
        </div>
      )}
      <div className="absolute inset-x-0 top-0 flex items-start justify-between p-2">
        {onToggle ? (
          <Checkbox
            checked={selected}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(id, e.shiftKey);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            aria-label={`Selecionar ${asset.title}`}
            className="border-white bg-black/30 shadow data-[state=checked]:border-primary"
          />
        ) : (
          <span />
        )}
        <div className="flex gap-1">
          {photo.people > 0 && (
            <Seal label={peopleCount(photo.people)}>
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">{photo.people}</span>
            </Seal>
          )}
          {photo.highlight && (
            <Seal label="Destaque">
              <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            </Seal>
          )}
          {photo.excluded && (
            <Seal label={`Fora da oferta${photo.excludeReason ? `: ${EXCLUSION_LABEL[photo.excludeReason]}` : ""}`}>
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            </Seal>
          )}
        </div>
      </div>
      <IconButton
        icon={Maximize2}
        label="Abrir"
        onClick={(e) => {
          e.stopPropagation();
          onOpen(id);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className="absolute bottom-1 right-1 h-7 w-7 bg-black/40 text-white hover:bg-black/60 hover:text-white"
      />
    </div>
  );
});

function Seal({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={label} className="flex h-6 min-w-6 items-center justify-center gap-1 rounded-full bg-black/60 px-1.5 text-xs text-white">
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
