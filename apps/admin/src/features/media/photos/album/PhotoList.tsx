import type { ReactNode } from "react";
import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { photosErrorMessage } from "../api";
import { PHOTO_GRID } from "./PhotoGrid";
import type { useAlbumPhotos } from "./use-album-photos";

interface PhotoListProps {
  query: ReturnType<typeof useAlbumPhotos>["query"];
  isEmpty: boolean;
  emptyTitle: string;
  onLoadMore: () => void;
  children: ReactNode;
}

/** Carregando, erro, vazio e "carregar mais" em volta da grade. */
export function PhotoList({ query, isEmpty, emptyTitle, onLoadMore, children }: PhotoListProps) {
  if (query.isPending) {
    return (
      <div className={PHOTO_GRID} aria-busy="true">
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-lg" />
        ))}
      </div>
    );
  }
  if (query.isError && isEmpty) {
    return (
      <EmptyState
        title={photosErrorMessage(query.error)}
        action={
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            Tentar de novo
          </Button>
        }
      />
    );
  }
  return (
    <>
      {isEmpty && !query.hasNextPage ? <EmptyState title={emptyTitle} /> : children}
      {query.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" disabled={query.isFetching} onClick={onLoadMore}>
            {query.isFetchingNextPage ? "Carregando…" : "Carregar mais"}
          </Button>
        </div>
      )}
    </>
  );
}
