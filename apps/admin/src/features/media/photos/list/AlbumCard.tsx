import { EyeOff, ImageIcon, Images, Star, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { StatusBadge, statusProps } from "@/components/kit";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate } from "@/lib/format";
import { ALBUM_STATE } from "../labels";
import type { Album } from "../types";

/** Cartão de um álbum na lista; o cartão inteiro leva ao álbum. */
export function AlbumCard({ album }: { album: Album }) {
  const [broken, setBroken] = useState(false);
  const { photos, processing, highlights, excluded } = album.closeStats
    ? { ...album.closeStats, processing: 0 }
    : album.counts;

  return (
    <Link
      to={`/midia/fotos/${album.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border bg-card transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative aspect-[3/2] bg-muted">
        {album.coverUrl && !broken ? (
          <img src={album.coverUrl} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <ImageIcon className="h-10 w-10" aria-hidden="true" />
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-full bg-background">
          <StatusBadge {...statusProps(ALBUM_STATE, album.displayState)} />
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="min-w-0">
          <h2 className="truncate font-semibold" title={album.title}>
            {album.title}
          </h2>
          <p className="text-sm text-muted-foreground">{formatDate(album.date)}</p>
        </div>
        <div className="mt-auto flex items-center gap-4 text-sm text-muted-foreground">
          <Count icon={Images} label="Fotos" value={photos} />
          <Count icon={Star} label="Destaques" value={highlights} />
          <Count icon={EyeOff} label="Fora da oferta" value={excluded} />
        </div>
        {processing > 0 && (
          <Progress value={(100 * (photos - processing)) / photos} className="h-1.5" aria-label="Fotos processadas" />
        )}
      </div>
    </Link>
  );
}

function Count({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: number }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <Icon className="h-4 w-4" role="img" aria-label={label} />
          {value.toLocaleString("pt-BR")}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
