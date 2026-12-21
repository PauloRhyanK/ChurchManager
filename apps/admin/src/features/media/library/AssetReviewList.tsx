import { CircleCheck } from "lucide-react";
import { EmptyState } from "@/components/kit";
import type { MediaAsset } from "../types";
import { AssetGrid } from "./AssetGrid";
import { SelectionBar } from "./SelectionBar";
import { useAssetSelection } from "./selection";
import type { LibraryFilters } from "./types";

export interface AssetReviewListProps {
  /** Só o que chegou por este link de envio (etapa 5). */
  uploadLinkId?: string;
  /** Só o que chegou neste lote recebido (etapa 5). */
  uploadBatchId?: string;
  /** Demais filtros da grade; a situação é sempre "em moderação". */
  filters?: Omit<LibraryFilters, "status" | "uploadLinkId" | "uploadBatchId">;
  /** Abrir um arquivo; sem isto, o cartão não oferece "Abrir". */
  onOpen?: (asset: MediaAsset, loadedIds: string[]) => void;
}

/**
 * Moderação: a grade dos arquivos em `IN_REVIEW` com a barra de aprovar e recusar (um arquivo usa
 * `POST /assets/:id/review`; vários, o lote). Usada pelo acervo e pela etapa 5 (link de envio).
 */
export function AssetReviewList({ uploadLinkId, uploadBatchId, filters, onOpen }: AssetReviewListProps) {
  const listFilters: LibraryFilters = { ...filters, uploadLinkId, uploadBatchId, status: ["IN_REVIEW"] };
  const selection = useAssetSelection(JSON.stringify(listFilters));

  return (
    <div className="space-y-3">
      <AssetGrid
        filters={listFilters}
        selected={selection.ids}
        onSelectedChange={(_, assets) => selection.set(assets)}
        onOpen={onOpen}
        empty={<EmptyState icon={CircleCheck} title="Nada esperando moderação" />}
      />
      <SelectionBar selection={selection.assets} onClear={selection.clear} mode="review" />
    </div>
  );
}
