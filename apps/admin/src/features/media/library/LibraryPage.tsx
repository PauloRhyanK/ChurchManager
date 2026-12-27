import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { FolderOpen, Lock, SlidersHorizontal, Upload, X } from "lucide-react";
import { EmptyState, FilterBar, IconButton, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { cn } from "@/lib/utils";
import { useMediaAccess } from "../access";
import { MEDIA_BASE } from "../api";
import type { MediaAsset } from "../types";
import { MediaUploader } from "../upload/MediaUploader";
import { AcervoTabs } from "../upload-links/AcervoTabs";
import { libraryApi, libraryKeys } from "./api";
import { AssetGrid } from "./AssetGrid";
import { AssetReviewList } from "./AssetReviewList";
import { useLibraryFilters } from "./filters";
import { LibrarySidebar } from "./LibrarySidebar";
import { SelectionBar } from "./SelectionBar";
import { useAssetSelection } from "./selection";
import type { LibraryFilters } from "./types";

/** Enquanto os arquivos do envio vão ficando prontos, a lista atualiza no máximo uma vez neste intervalo. */
const REFRESH_EVERY_MS = 5000;

/** `/midia/acervo`: busca, lateral de filtros e coleções, grade e envio. Exige `MEDIA` `VIEW`. */
export default function LibraryPage() {
  const { can } = usePermissions();
  if (!can("MEDIA", "VIEW")) {
    return (
      <PageShell title="Acervo" icon={FolderOpen}>
        <EmptyState icon={Lock} title="Você não tem permissão para ver o acervo." />
      </PageShell>
    );
  }
  return <LibraryView />;
}

function LibraryView() {
  const { filters, set, reset } = useLibraryFilters();
  const { isTeam } = useMediaAccess();
  const navigate = useNavigate();
  const location = useLocation();
  // Outros filtros, outra visão: a seleção volta vazia.
  const selection = useAssetSelection(JSON.stringify(filters));
  const [showFilters, setShowFilters] = useState(false);
  const refresh = useThrottledRefresh();
  const upload = useUploadPanel(filters, refresh);
  // Só "em moderação" na situação: a grade vira a moderação (aprovar e recusar).
  const reviewing = filters.status?.length === 1 && filters.status[0] === "IN_REVIEW";
  const { status: _status, uploadLinkId, uploadBatchId, ...reviewFilters } = filters;

  const onSearch = useCallback((q: string) => set({ q: q || undefined }), [set]);
  const onOpen = (asset: MediaAsset, loadedIds: string[]) =>
    navigate(`/midia/acervo/${asset.id}`, { state: { ids: loadedIds, search: location.search } });
  const empty = (
    <EmptyState
      icon={FolderOpen}
      title="Nenhum arquivo por aqui"
      action={isTeam ? <Button onClick={upload.open}>Enviar arquivos</Button> : undefined}
    />
  );

  return (
    <PageShell title="Acervo" icon={FolderOpen}>
      <AcervoTabs active="arquivos" />
      <FilterBar
        search={{ value: filters.q ?? "", onChange: onSearch, placeholder: "Buscar por nome, etiqueta ou crédito" }}
        onClear={reset}
        hasActiveFilters={Object.keys(filters).length > 0}
        actions={
          <>
            <IconButton
              icon={SlidersHorizontal}
              label={showFilters ? "Esconder filtros" : "Filtros"}
              variant="outline"
              className="lg:hidden"
              aria-expanded={showFilters}
              onClick={() => setShowFilters((v) => !v)}
            />
            {isTeam && (
              <Button onClick={upload.open}>
                <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
                Enviar arquivos
              </Button>
            )}
          </>
        }
      />

      {/* Fica montado depois de aberto: fechar só esconde, e o envio que ainda processa continua sendo acompanhado. */}
      {upload.used && (
        <section
          ref={upload.ref}
          aria-label="Envio de arquivos"
          className={cn("space-y-3 rounded-xl border bg-card p-4", !upload.isOpen && "hidden")}
        >
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{upload.destinationLabel}</p>
            {upload.busy && <span className="text-xs text-muted-foreground">Aguarde o envio terminar para fechar.</span>}
            <IconButton icon={X} label="Fechar envio" disabled={upload.busy} onClick={upload.close} />
          </div>
          <MediaUploader
            baseUrl={MEDIA_BASE}
            options={{
              beginFields: upload.destination ? { collectionId: upload.destination } : undefined,
              onSettled: refresh.soon,
            }}
            onBusyChange={upload.onBusyChange}
          />
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <LibrarySidebar
          filters={filters}
          onChange={set}
          canManage={isTeam}
          className={cn(!showFilters && "hidden", "lg:block")}
        />
        {reviewing ? (
          <AssetReviewList
            filters={reviewFilters}
            uploadLinkId={uploadLinkId}
            uploadBatchId={uploadBatchId}
            onOpen={onOpen}
          />
        ) : (
          <div className="space-y-3">
            <AssetGrid
              filters={filters}
              selected={selection.ids}
              onSelectedChange={(_, assets) => selection.set(assets)}
              onOpen={onOpen}
              empty={empty}
            />
            <SelectionBar
              selection={selection.assets}
              onClear={selection.clear}
              mode="library"
              archived={filters.archived === true}
            />
          </div>
        )}
      </div>
    </PageShell>
  );
}

/** Atualiza lista, contagens e coleções: na hora (`now`) ou no máximo uma vez a cada 5 s (`soon`). */
function useThrottledRefresh() {
  const qc = useQueryClient();
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const now = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    last.current = Date.now();
    for (const queryKey of [libraryKeys.list, libraryKeys.facets, libraryKeys.collections]) {
      void qc.invalidateQueries({ queryKey });
    }
  }, [qc]);
  const soon = useCallback(() => {
    if (timer.current !== undefined) return;
    timer.current = setTimeout(now, Math.max(0, last.current + REFRESH_EVERY_MS - Date.now()));
  }, [now]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return { now, soon };
}

/**
 * Painel de envio da página. O destino é a coleção do filtro (nenhuma em "Todas" e "Sem coleção") e
 * fica fixo enquanto há envio em curso, para a fila não mudar de coleção no meio. Com envio em curso o
 * painel não fecha; ao terminar, a lista atualiza.
 */
function useUploadPanel(filters: LibraryFilters, refresh: { now: () => void }) {
  const [used, setUsed] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wasBusy = useRef(false);
  const ref = useRef<HTMLElement>(null);
  const current = filters.collectionId && filters.collectionId !== "none" ? filters.collectionId : undefined;
  const [locked, setLocked] = useState<string | undefined>(undefined);
  const destination = busy ? locked : current;

  const collections = useQuery({ queryKey: libraryKeys.collections, queryFn: libraryApi.collections, enabled: used });
  const name = destination ? collections.data?.find((c) => c.id === destination)?.name : undefined;
  const destinationLabel = destination ? `Enviar para ${name ?? "a coleção escolhida"}` : "Enviar sem coleção";

  const onBusyChange = (next: boolean) => {
    if (next && !wasBusy.current) setLocked(current);
    if (!next && wasBusy.current) refresh.now();
    wasBusy.current = next;
    setBusy(next);
  };
  const open = () => {
    setUsed(true);
    setIsOpen(true);
    requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };
  const close = () => {
    if (!busy) setIsOpen(false);
  };

  return { used, isOpen, busy, ref, destination, destinationLabel, onBusyChange, open, close };
}
