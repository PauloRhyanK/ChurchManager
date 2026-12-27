import { useQueryClient } from "@tanstack/react-query";
import { EyeOff, Images, Star, Tag, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toggleSelection, type SelectionState } from "../../library/library-rules";
import { photoKeys, type Album, type AlbumExclusion, type AlbumPhotoView } from "../types";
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

type CurationView = Extract<AlbumPhotoView, "all" | "offered" | "excluded" | "highlights">;

/** Filtros da grade; cada um é também um contador do álbum. */
function views({ counts }: Album): { value: CurationView; label: string; icon: LucideIcon; count: number }[] {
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
  ];
}

/** Escolher destaques, tirar da oferta e apagar. Sem `canCurate`, só leitura. */
export function CurationTab({ album, queue }: { album: Album; queue: CurationQueue }) {
  const qc = useQueryClient();
  const { canCurate } = album.permissions;
  const [view, setView] = useState<CurationView>("all");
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
      toast.success(n === 1 ? "1 foto atualizada." : `${n} fotos atualizadas.`, { action: { label: "Desfazer", onClick: () => undo(step) } });
    }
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
      <ToggleGroup type="single" value={view} onValueChange={changeView} className="flex-wrap justify-start" aria-label="Filtrar fotos">
        {views(album).map(({ value, label, icon: Icon, count }) => (
          <ToggleGroupItem key={value} value={value} variant="outline" size="sm" className="gap-2">
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
            <span className="tabular-nums text-muted-foreground">{count.toLocaleString("pt-BR")}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <PhotoList
        query={query}
        isEmpty={visible.length === 0}
        emptyTitle={view === "all" ? "Nenhuma foto no álbum" : "Nenhuma foto neste filtro"}
        onLoadMore={() => void loadMore()}
      >
        <PhotoGrid photos={visible} selected={selected} onOpen={setOpenId} onToggle={canCurate ? toggle : undefined} />
      </PhotoList>
      {canCurate && (
        <SelectionBar
          selection={selectedPhotos}
          onClear={() => setSelection(NONE)}
          onOp={(op) => void runBatch(op)}
          onDelete={async (ids) => {
            await remove(ids);
            setSelection(NONE);
          }}
        />
      )}
      {index >= 0 && (
        <PhotoViewer
          photos={inViewer}
          index={index}
          onIndex={showAt}
          onClose={closeViewer}
          canCurate={canCurate}
          lastReason={lastReason}
          onUndo={() => undo()}
          onOp={(op) => {
            setKept((k) => new Set([...k, ...op.ids]));
            run(op);
          }}
        />
      )}
    </div>
  );
}
