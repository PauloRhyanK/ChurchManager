import { useInfiniteQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaAccess } from "../access";
import type { MediaAsset } from "../types";
import { libraryApi, libraryKeys } from "./api";
import { AssetCard } from "./AssetCard";
import { canOpenFull, toggleSelection } from "./library-rules";
import type { LibraryFilters } from "./types";

const GRID = "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6";

export interface AssetGridProps {
  filters: LibraryFilters;
  /** Ids marcados. */
  selected: string[];
  /** Nova seleção: os ids e, deles, os arquivos que estão carregados (na mesma ordem). */
  onSelectedChange: (ids: string[], assets: MediaAsset[]) => void;
  /** Abrir um arquivo; `loadedIds` é a ordem do que já foi carregado (anterior e próximo no detalhe). */
  onOpen?: (asset: MediaAsset, loadedIds: string[]) => void;
  /** O que mostrar quando não há arquivos. */
  empty?: ReactNode;
}

/**
 * Grade de miniaturas do acervo, 60 por vez, com "carregar mais". Clique no cartão marca; Shift marca o
 * intervalo desde o último clique, sobre o que está carregado; "Abrir" e o duplo clique abrem.
 */
export function AssetGrid({ filters, selected, onSelectedChange, onOpen, empty }: AssetGridProps) {
  const { isAdmin } = useMediaAccess();
  const [anchor, setAnchor] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: [...libraryKeys.list, filters],
    queryFn: ({ pageParam }) => libraryApi.list(filters, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const loadedIds = items.map((a) => a.id);
  const total = q.data?.pages[0]?.total ?? 0;

  if (q.isLoading) {
    return (
      <div className={GRID} aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-lg" />
        ))}
      </div>
    );
  }
  if (q.isError) {
    return (
      <EmptyState
        title="Não foi possível carregar o acervo"
        action={
          <Button size="sm" onClick={() => void q.refetch()}>
            Tentar de novo
          </Button>
        }
      />
    );
  }
  if (items.length === 0) return <>{empty ?? <EmptyState title="Nenhum arquivo encontrado" />}</>;

  const toggle = (id: string, shift: boolean) => {
    // Seleção limpa por fora (filtro, lote feito): o Shift recomeça do zero.
    const next = toggleSelection({ selected, anchor: selected.length ? anchor : null }, loadedIds, id, shift);
    setAnchor(next.anchor);
    const byId = new Map(items.map((a) => [a.id, a]));
    onSelectedChange(next.selected, next.selected.flatMap((s) => byId.get(s) ?? []));
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {total === 1 ? "1 arquivo" : `${total.toLocaleString("pt-BR")} arquivos`}
      </p>
      <ul className={GRID}>
        {items.map((asset) => (
          <li key={asset.id}>
            <AssetCard
              asset={asset}
              selected={selected.includes(asset.id)}
              onToggle={(shift) => toggle(asset.id, shift)}
              locked={!canOpenFull(asset, { isAdmin })}
              onOpen={onOpen ? () => onOpen(asset, loadedIds) : undefined}
            />
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <div className="text-center">
          <Button variant="outline" size="sm" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? "Carregando…" : "Carregar mais"}
          </Button>
        </div>
      )}
    </div>
  );
}
