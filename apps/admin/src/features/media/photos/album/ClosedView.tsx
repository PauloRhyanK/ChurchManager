import { EyeOff, Images, Loader2, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import { StatGrid } from "@/components/kit";
import type { Album } from "../types";
import { PhotoGrid } from "./PhotoGrid";
import { PhotoList } from "./PhotoList";
import { PhotoViewer } from "./PhotoViewer";
import { useAlbumPhotos } from "./use-album-photos";

/** Álbum encerrado: os números guardados e os destaques, só leitura. */
export function ClosedView({ album }: { album: Album }) {
  const { query, photos } = useAlbumPhotos(album.id, "highlights");
  const [openId, setOpenId] = useState<string | null>(null);
  const index = photos.findIndex((p) => p.id === openId);
  const stats = album.closeStats;
  const n = (value: number) => value.toLocaleString("pt-BR");

  return (
    <div className="space-y-6">
      {album.displayState === "CLOSING" && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Encerrando…
        </p>
      )}
      {stats && (
        <StatGrid
          items={[
            { title: "Fotos", value: n(stats.photos), icon: Images },
            { title: "Destaques", value: n(stats.highlights), icon: Star },
            { title: "Fora da oferta", value: n(stats.excluded), icon: EyeOff },
            { title: "Apagadas", value: n(stats.deleted), icon: Trash2 },
          ]}
        />
      )}
      <PhotoList
        query={query}
        isEmpty={photos.length === 0}
        emptyTitle="Nenhum destaque neste álbum"
        onLoadMore={() => void query.fetchNextPage()}
      >
        <PhotoGrid photos={photos} onOpen={setOpenId} />
      </PhotoList>
      {index >= 0 && (
        <PhotoViewer
          photos={photos}
          index={index}
          onIndex={(i) => setOpenId(photos[i].id)}
          onClose={() => setOpenId(null)}
          canCurate={false}
          onOp={() => undefined}
        />
      )}
    </div>
  );
}
