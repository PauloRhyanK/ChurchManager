import { ChevronLeft, ChevronRight, Images, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState, FilterBar, IconButton, PageShell, usePagedQuery } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaAccess } from "../../access";
import { photosApi, photosErrorMessage } from "../api";
import { photoKeys, type AlbumStatus } from "../types";
import { PhotosTabs } from "../PhotosTabs";
import { AlbumCard } from "./AlbumCard";
import { NewAlbumDialog } from "./NewAlbumDialog";

const PAGE_SIZE = 24;
const PROCESSING_POLL_MS = 5000;
const GRID = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

/** `PUBLISHED` entra com a oferta ao membro. */
const STATUS_OPTIONS: { value: AlbumStatus; label: string }[] = [
  { value: "OPEN", label: "Recebendo fotos" },
  { value: "CURATION", label: "Em curadoria" },
  { value: "READY", label: "Pronto" },
  { value: "CLOSED", label: "Encerrado" },
];

/** `/midia/fotos`: um cartão por álbum de fotos do culto. */
export default function AlbumsPage() {
  const { isPhotos, isAdmin } = useMediaAccess();
  const canWrite = isPhotos || isAdmin;
  const [creating, setCreating] = useState(false);
  const list = usePagedQuery({
    queryKey: photoKeys.albums,
    queryFn: photosApi.list,
    filters: ["status", "from", "to"] as const,
    defaultLimit: PAGE_SIZE,
  });
  const { query, filters, page, limit } = list;
  const items = query.data?.items ?? [];
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / limit));

  const { refetch } = query;
  const processing = items.some((a) => ["PROCESSING", "RECOGNIZING", "CLOSING"].includes(a.displayState));
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => void refetch(), PROCESSING_POLL_MS);
    return () => clearInterval(timer);
  }, [processing, refetch]);

  const newAlbum = canWrite && (
    <Button className="gap-2" onClick={() => setCreating(true)}>
      <Plus className="h-4 w-4" aria-hidden="true" /> Novo álbum
    </Button>
  );

  return (
    <PageShell title="Fotos do culto" icon={Images} actions={newAlbum || undefined}>
      <PhotosTabs />
      <FilterBar
        period={{ value: { from: filters.from, to: filters.to }, onChange: list.setPeriod, allowAll: true }}
        selects={[
          {
            key: "status",
            label: "Situação",
            value: filters.status,
            onChange: (value) => list.setFilter("status", value),
            allLabel: "Todas as situações",
            options: STATUS_OPTIONS,
          },
        ]}
        onClear={list.reset}
        hasActiveFilters={list.hasActiveFilters}
      />
      {query.isPending ? (
        <div className={GRID} aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      ) : query.isError && !query.data ? (
        <EmptyState
          title={photosErrorMessage(query.error)}
          action={
            <Button variant="outline" onClick={() => void query.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      ) : items.length === 0 ? (
        list.hasActiveFilters ? (
          <EmptyState icon={Images} title="Nenhum álbum com esses filtros" />
        ) : (
          <EmptyState icon={Images} title="Nenhum álbum ainda" action={newAlbum || undefined} />
        )
      ) : (
        <div className={GRID}>
          {items.map((album) => (
            <AlbumCard key={album.id} album={album} />
          ))}
        </div>
      )}
      {(pages > 1 || page > 1) && (
        <nav aria-label="Páginas" className="flex items-center justify-center gap-3 text-sm">
          <IconButton icon={ChevronLeft} label="Página anterior" disabled={page <= 1} onClick={() => list.setPage(page - 1)} />
          <span className="tabular-nums text-muted-foreground">
            {page} de {pages}
          </span>
          <IconButton icon={ChevronRight} label="Próxima página" disabled={page >= pages} onClick={() => list.setPage(page + 1)} />
        </nav>
      )}
      <NewAlbumDialog open={creating} onOpenChange={setCreating} />
    </PageShell>
  );
}
