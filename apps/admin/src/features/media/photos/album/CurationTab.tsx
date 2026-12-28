import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Baby, EyeOff, Flag, Images, Star, Tag, Users, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import type { Paged } from "@/components/kit";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toggleSelection, type SelectionState } from "../../library/library-rules";
import { useMediaAccess } from "../../access";
import { canTagIn } from "../faces/can-tag";
import { offerKeys } from "../offer/types";
import { photoKeys, type Album, type AlbumExclusion, type AlbumPhoto, type AlbumPhotoView } from "../types";
import { inView, type CurationOp } from "./curation-state";
import { PhotoGrid } from "./PhotoGrid";
import { PhotoList } from "./PhotoList";
import { PhotoViewer } from "./PhotoViewer";
import { SelectionBar } from "./SelectionBar";
import { useCuration } from "./use-album-photos";
import type { CurationQueue } from "./use-curation-queue";

const NONE: SelectionState = { selected: [], anchor: null };
/** Faltando estas fotos para o fim, o visualizador já pede a próxima página. */
const NEAR_END = 10;

type CurationView = Extract<AlbumPhotoView, "all" | "offered" | "excluded" | "highlights" | "withPeople" | "autoExcluded" | "removalRequested">;

/** Filtros da grade; quase todos são também um contador do álbum. */
function views({ counts, recognition, offer }: Album): { value: CurationView; label: string; icon: LucideIcon; count?: number }[] {
  return [
    { value: "all", label: "Todas", icon: Images, count: counts.photos },
    // Arquivo que ainda processa ou falhou não está na oferta; o excluído pode ser um deles, daí o piso.
    {
      value: "offered",
      label: "Na oferta",
      icon: Tag,
      count: Math.max(0, counts.photos - counts.excluded - counts.processing - counts.failed),
    },
    { value: "excluded", label: "Fora da oferta", icon: EyeOff, count: counts.excluded },
    { value: "highlights", label: "Destaques", icon: Star, count: counts.highlights },
    { value: "withPeople", label: "Com pessoas", icon: Users },
    ...(recognition ? [{ value: "autoExcluded" as const, label: "Saíram sozinhas", icon: Baby }] : []),
    ...(offer ? [{ value: "removalRequested" as const, label: "Pedido de retirada", icon: Flag, count: offer.removalRequests }] : []),
  ];
}

/**
 * Escolher destaques, tirar da oferta e apagar. `removalsOnly`: álbum encerrado, só os pedidos de
 * retirada, que a coordenação ainda decide. Sem `canExclude`, só leitura; publicado, já não há destaque a escolher.
 */
export function CurationTab({ album, queue, removalsOnly = false }: { album: Album; queue: CurationQueue; removalsOnly?: boolean }) {
  const qc = useQueryClient();
  const { canCurate, canExclude, canDeletePhotos, canSettleRemovals } = album.permissions;
  const { isPhotos, isAdmin } = useMediaAccess();
  // O atalho da aba Pessoas já chega com o filtro.
  const [searchParams] = useSearchParams();
  const [view, setView] = useState<CurationView>(() => removalsOnly ? "removalRequested" : views(album).find((v) => v.value === searchParams.get("filtro"))?.value ?? "all");
  /** Decidir um pedido não se desfaz: ele não voltaria. */
  const settling = canSettleRemovals && view === "removalRequested";
  const { query, photos, apply, undo, remove, loadMore, canExtend } = useCuration(album.id, view, queue);
  const [selection, setSelection] = useState<SelectionState>(NONE);
  const [lastReason, setLastReason] = useState<AlbumExclusion | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** Mexidas com o visualizador aberto: ficam nele mesmo que saiam do filtro. */
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());

  // As miniaturas aparecem quando o processamento do álbum termina.
  const processing = album.counts.processing > 0;
  const wasProcessing = useRef(processing);
  useEffect(() => {
    if (wasProcessing.current && !processing) void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id) });
    wasProcessing.current = processing;
  }, [album.id, processing, qc]);

  const visible = useMemo(() => photos.filter((p) => inView(p, view)), [photos, view]);
  const inViewer = useMemo(() => photos.filter((p) => inView(p, view) || kept.has(p.id)), [photos, view, kept]);
  const orderedIds = useMemo(() => visible.map((p) => p.id), [visible]);
  const selected = useMemo(() => new Set(selection.selected), [selection.selected]);
  const selectedPhotos = useMemo(() => visible.filter((p) => selected.has(p.id)), [visible, selected]);

  const toggle = useCallback(
    (id: string, shift: boolean) => setSelection((s) => toggleSelection(s, orderedIds, id, shift)),
    [orderedIds],
  );
  const changeView = (next: string) => {
    if (!next) return;
    setView(next as CurationView);
    setSelection(NONE);
  };

  const run = (op: CurationOp) => {
    if (op.reason) setLastReason(op.reason);
    return apply(op);
  };
  const runBatch = async (op: CurationOp) => {
    setSelection(NONE);
    const { step, saved } = run(op);
    if (await saved) {
      const n = op.ids.length;
      toast.success(
        n === 1 ? "1 foto atualizada." : `${n} fotos atualizadas.`,
        settling ? undefined : { action: { label: "Desfazer", onClick: () => undo(step) } },
      );
      if (settling) void qc.invalidateQueries({ queryKey: offerKeys.album(album.id) });
    }
  };

  /** Só o selo da foto muda: buscar de novo tiraria do lugar a que está aberta. */
  const peopleChanged = (photoId: string, people: number) => {
    setKept((k) => new Set([...k, photoId]));
    qc.setQueriesData<InfiniteData<Paged<AlbumPhoto>, number>>({ queryKey: photoKeys.photos(album.id) }, (data) =>
      data?.pages
        ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((p) => (p.id === photoId ? { ...p, people } : p)) })) }
        : data,
    );
    void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id), refetchType: "none" });
  };

  const index = inViewer.findIndex((p) => p.id === openId);
  const showAt = (next: number) => {
    setOpenId(inViewer[next].id);
    if (next >= inViewer.length - NEAR_END && query.hasNextPage && !query.isFetching && canExtend()) void loadMore();
  };
  const closeViewer = () => {
    setOpenId(null);
    setKept(new Set());
  };

  return (
    <div className="space-y-4">
      {!removalsOnly && (
        <ToggleGroup type="single" value={view} onValueChange={changeView} className="flex-wrap justify-start" aria-label="Filtrar fotos">
          {views(album).map(({ value, label, icon: Icon, count }) => (
            <ToggleGroupItem key={value} value={value} variant="outline" size="sm" className="gap-2">
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
              {count !== undefined && <span className="tabular-nums text-muted-foreground">{count.toLocaleString("pt-BR")}</span>}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <PhotoList
        query={query}
        isEmpty={visible.length === 0}
        emptyTitle={view === "all" ? "Nenhuma foto no álbum" : "Nenhuma foto neste filtro"}
        onLoadMore={() => void loadMore()}
      >
        <PhotoGrid photos={visible} selected={selected} onOpen={setOpenId} onToggle={canExclude || settling ? toggle : undefined} />
      </PhotoList>
      {(canExclude || settling) && (
        <SelectionBar
          selection={selectedPhotos}
          canHighlight={canCurate}
          canUnhighlight={canCurate || settling}
          offerOver={album.status === "CLOSED"}
          onClear={() => setSelection(NONE)}
          onOp={(op) => void runBatch(op)}
          onDelete={
            canDeletePhotos || settling
              ? async (ids) => {
                  await remove(ids);
                  setSelection(NONE);
                }
              : undefined
          }
        />
      )}
      {index >= 0 && (
        <PhotoViewer
          photos={inViewer}
          index={index}
          onIndex={showAt}
          onClose={closeViewer}
          canCurate={canCurate}
          canExclude={canExclude}
          lastReason={lastReason}
          onUndo={settling ? undefined : () => undo()}
          people={{ albumId: album.id, canTag: (isPhotos || isAdmin) && canTagIn(album.status), onChanged: peopleChanged }}
          onOp={(op) => {
            setKept((k) => new Set([...k, ...op.ids]));
            run(op);
          }}
        />
      )}
    </div>
  );
}
