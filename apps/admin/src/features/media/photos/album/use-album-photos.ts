import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { retryUnlessClientError } from "../../library/api";
import { photosApi, photosErrorMessage } from "../api";
import { photoCount } from "../labels";
import { photoKeys, type AlbumPhotoView } from "../types";
import { applyOp, undoOps, type CurationMark, type CurationOp } from "./curation-state";
import type { CurationQueue } from "./use-curation-queue";

const PAGE_SIZE = 100;

/** Fotos de uma visão do álbum, de 100 em 100. */
export function useAlbumPhotos(albumId: string, view: AlbumPhotoView) {
  const query = useInfiniteQuery({
    queryKey: [...photoKeys.photos(albumId), view],
    queryFn: ({ pageParam }) => photosApi.photos(albumId, { view, page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
    retry: retryUnlessClientError,
  });
  // Foto nova empurra as outras para a página seguinte: a repetida aparece uma vez só.
  const photos = useMemo(
    () => [...new Map((query.data?.pages ?? []).flatMap((p) => p.items).map((p) => [p.id, p])).values()],
    [query.data],
  );
  return { query, photos };
}

export interface CurationStep {
  op: CurationOp;
  before: CurationMark[];
}

/** Curadoria de uma visão: a tela muda na hora e a ação entra na fila do álbum. */
export function useCuration(albumId: string, view: AlbumPhotoView, queue: CurationQueue) {
  const qc = useQueryClient();
  const { query, photos: loaded } = useAlbumPhotos(albumId, view);
  const { ops, send, flush } = queue;
  const photos = useMemo(() => (ops.length ? loaded.map((p) => ops.reduce(applyOp, p)) : loaded), [loaded, ops]);
  const last = useRef<CurationStep | null>(null);
  /** A visão filtrada perdeu ou ganhou fotos: a próxima página da API não emenda mais na última. */
  const stale = useRef(false);
  const current = useRef(photos);
  useEffect(() => {
    current.current = photos;
  }, [photos]);
  useEffect(() => {
    stale.current = false;
  }, [view]);

  const run = useCallback(
    (op: CurationOp) => {
      current.current = current.current.map((p) => applyOp(p, op));
      stale.current = true;
      return send(op, view);
    },
    [send, view],
  );

  /** Devolve o passo, para o aviso daquela ação poder desfazê-la. */
  const apply = useCallback(
    (op: CurationOp) => {
      const step: CurationStep = { op, before: current.current.filter((p) => op.ids.includes(p.id)) };
      last.current = step;
      const saved = run(op);
      void saved.then((ok) => {
        if (!ok && last.current === step) last.current = null;
      });
      return { step, saved };
    },
    [run],
  );

  /** Sem passo, desfaz a última ação. */
  const undo = useCallback(
    (step: CurationStep | null = last.current) => {
      if (step === last.current) last.current = null;
      if (step) undoOps(step.op, step.before).forEach((op) => void run(op));
    },
    [run],
  );

  /** Apaga de vez; a recusa sobe para o diálogo de confirmação. */
  const remove = useCallback(
    async (ids: string[]) => {
      await flush();
      try {
        const { updated } = await photosApi.batch(albumId, ids, "DELETE");
        toast.success(`${photoCount(updated)} ${updated === 1 ? "apagada" : "apagadas"}.`);
      } catch (err) {
        throw new Error(photosErrorMessage(err));
      } finally {
        last.current = null;
        void qc.invalidateQueries({ queryKey: photoKeys.photos(albumId) });
        void qc.invalidateQueries({ queryKey: photoKeys.album(albumId) });
      }
    },
    [albumId, flush, qc],
  );

  const { refetch, fetchNextPage } = query;
  const loadMore = useCallback(async () => {
    if (stale.current && view !== "all") {
      await flush();
      await refetch();
      stale.current = false;
    }
    await fetchNextPage();
  }, [fetchNextPage, flush, refetch, view]);
  /** No visualizador, recarregar a visão filtrada tiraria a foto aberta do lugar. */
  const canExtend = useCallback(() => view === "all" || !stale.current, [view]);

  return { query, photos, apply, undo, remove, loadMore, canExtend };
}
