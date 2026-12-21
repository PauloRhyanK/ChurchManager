import { useCallback, useMemo, useState } from "react";
import type { MediaAsset } from "../types";

const NONE: MediaAsset[] = [];

/**
 * Arquivos marcados numa visão da grade. `viewKey` identifica a visão (os filtros): quando muda,
 * a seleção é descartada (voltar aos filtros de antes não a traz de volta).
 */
export function useAssetSelection(viewKey: string): {
  assets: MediaAsset[];
  ids: string[];
  set: (assets: MediaAsset[]) => void;
  clear: () => void;
} {
  const [state, setState] = useState<{ key: string; assets: MediaAsset[] }>({ key: viewKey, assets: NONE });
  // Ajuste durante a renderização (padrão do React para estado que depende de prop): sem efeito.
  if (state.key !== viewKey) setState({ key: viewKey, assets: NONE });
  const assets = state.key === viewKey ? state.assets : NONE;
  const ids = useMemo(() => assets.map((a) => a.id), [assets]);
  const set = useCallback((next: MediaAsset[]) => setState({ key: viewKey, assets: next }), [viewKey]);
  const clear = useCallback(() => setState({ key: viewKey, assets: NONE }), [viewKey]);
  return { assets, ids, set, clear };
}
