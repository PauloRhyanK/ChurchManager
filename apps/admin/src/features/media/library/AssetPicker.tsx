import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FilterBar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MEDIA_KIND_LABELS } from "../labels";
import type { MediaAsset, MediaAssetKind } from "../types";
import { libraryApi, libraryKeys } from "./api";
import { AssetGrid } from "./AssetGrid";
import { LIBRARY_KINDS } from "./filters";
import { flattenCollections } from "./library-rules";
import type { LibraryFilters } from "./types";

export interface AssetPickerProps {
  open: boolean;
  onClose: () => void;
  /** Os arquivos escolhidos; depois disso o seletor fecha (`onClose`). */
  onPick: (assets: MediaAsset[]) => void;
  /** Marca vários e confirma em "Usar selecionados"; sem isto, o clique escolhe e fecha. */
  multiple?: boolean;
}

/**
 * Escolher arquivos do acervo (etapas 3 e seguintes). Busca, tipo e coleção ficam no próprio seletor
 * (a URL da página não muda), e só aparecem os ativos não arquivados.
 */
export function AssetPicker({ open, onClose, onPick, multiple = false }: AssetPickerProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{multiple ? "Escolher arquivos" : "Escolher arquivo"}</DialogTitle>
          <DialogDescription>
            {multiple ? "Marque os arquivos do acervo e confirme." : "Clique no arquivo do acervo que quer usar."}
          </DialogDescription>
        </DialogHeader>
        {/* Fechar desmonta o conteúdo: cada abertura começa sem busca e sem marcados. */}
        <PickerBody
          multiple={multiple}
          onCancel={onClose}
          onDone={(assets) => {
            onPick(assets);
            onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

interface PickerBodyProps {
  multiple: boolean;
  onCancel: () => void;
  onDone: (assets: MediaAsset[]) => void;
}

function PickerBody({ multiple, onCancel, onDone }: PickerBodyProps) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [collectionId, setCollectionId] = useState("");
  // Marcados de buscas anteriores continuam marcados.
  const [picked, setPicked] = useState<MediaAsset[]>([]);
  const collections = useQuery({ queryKey: libraryKeys.collections, queryFn: libraryApi.collections });
  const collectionOptions = useMemo(
    () => [
      { value: "none", label: "Sem coleção" },
      ...flattenCollections(collections.data ?? []).map((f) => ({
        value: f.node.id,
        label: `${"\u00a0\u00a0\u00a0".repeat(f.depth - 1)}${f.node.name}`,
      })),
    ],
    [collections.data],
  );
  // Sem situação nem arquivados: a visão padrão da API (ativos, não arquivados).
  const filters: LibraryFilters = {
    q: q || undefined,
    kind: kind ? [kind as MediaAssetKind] : undefined,
    collectionId: collectionId || undefined,
  };

  const onSelectedChange = (ids: string[], loaded: MediaAsset[]) => {
    const known = new Map([...picked, ...loaded].map((a) => [a.id, a]));
    const next = ids.flatMap((id) => known.get(id) ?? []);
    if (multiple) setPicked(next);
    else if (next.length) onDone(next.slice(-1));
  };

  return (
    <>
      <FilterBar
        search={{ value: q, onChange: setQ, placeholder: "Buscar por nome, etiqueta ou crédito" }}
        selects={[
          {
            key: "kind",
            label: "Tipo",
            value: kind,
            onChange: setKind,
            allLabel: "Todos os tipos",
            options: LIBRARY_KINDS.map((k) => ({ value: k, label: MEDIA_KIND_LABELS[k] })),
          },
          {
            key: "collectionId",
            label: "Coleção",
            value: collectionId,
            onChange: setCollectionId,
            allLabel: "Todas as coleções",
            options: collectionOptions,
          },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        <AssetGrid
          filters={filters}
          selected={multiple ? picked.map((a) => a.id) : []}
          onSelectedChange={onSelectedChange}
        />
      </div>
      <DialogFooter className="items-center gap-2 sm:space-x-0">
        {multiple && (
          <span className="mr-auto text-sm text-muted-foreground" aria-live="polite">
            {picked.length === 1 ? "1 selecionado" : `${picked.length} selecionados`}
          </span>
        )}
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        {multiple && (
          <Button type="button" disabled={picked.length === 0} onClick={() => onDone(picked)}>
            Usar selecionados
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
