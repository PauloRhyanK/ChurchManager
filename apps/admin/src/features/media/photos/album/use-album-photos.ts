import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import type { Paged } from "@/components/kit";
import { retryUnlessClientError } from "../../library/api";
import { photosApi, photosErrorMessage } from "../api";
import { photoCount } from "../labels";
import { photoKeys, type AlbumPhoto, type AlbumPhotoView } from "../types";
import { applyOp, undoOps, type CurationMark, type CurationOp } from "./curation-state";

const PAGE_SIZE = 100;
type PhotoPages = InfiniteData<Paged<AlbumPhoto>, number>;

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

/**
 * Curadoria de uma visão: a tela muda na hora e a API recebe uma ação por vez, na ordem. Se a API
 * recusa, a grade volta ao que está gravado.
 */
export function useCuration(albumId: string, view: AlbumPhotoView) {
  const qc = useQueryClient();
  const { query, photos } = useAlbumPhotos(albumId, view);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const last = useRef<{ op: CurationOp; before: CurationMark[] } | null>(null);
  /** A visão filtrada perdeu ou ganhou fotos: a próxima página da API não emenda mais na última. */
  const stale = useRef(false);
  const current = useRef(photos);
  useEffect(() => {
    current.current = photos;
  }, [photos]);
  useEffect(() => {
    stale.current = false;
    last.current = null;
  }, [view]);

  const send = useCallback(
    (op: CurationOp) => {
      const key = photoKeys.photos(albumId);
      current.current = current.current.map((p) => applyOp(p, op));
      qc.setQueryData<PhotoPages>([...key, view], (data) =>
        data && { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((p) => applyOp(p, op)) })) },
      );
      stale.current = true;
      const run = async () => {
        try {
          await photosApi.batch(albumId, op.ids, op.action, op.reason);
          // As outras visões só buscam de novo quando forem abertas.
          void qc.invalidateQueries({ queryKey: key, refetchType: "none" });
          return true;
        } catch (err) {
          last.current = null;
          toast.error(photosErrorMessage(err));
          await qc.invalidateQueries({ queryKey: key });
          return false;
        } finally {
          void qc.invalidateQueries({ queryKey: photoKeys.album(albumId) });
        }
      };
      const result = chain.current.then(run);
      chain.current = result;
      return result;
    },
    [albumId, qc, view],
  );

  const apply = useCallback(
    (op: CurationOp) => {
      last.current = { op, before: current.current.filter((p) => op.ids.includes(p.id)) };
      return send(op);
    },
    [send],
  );

  const undo = useCallback(() => {
    const done = last.current;
    last.current = null;
    if (done) undoOps(done.op, done.before).forEach((op) => void send(op));
  }, [send]);

  /** Apaga de vez; a recusa sobe para o diálogo de confirmação. */
  const remove = useCallback(
    async (ids: string[]) => {
      await chain.current;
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
    [albumId, qc],
  );

  const { refetch, fetchNextPage } = query;
  const loadMore = useCallback(async () => {
    if (stale.current && view !== "all") {
      await chain.current;
      await refetch();
      stale.current = false;
    }
    await fetchNextPage();
  }, [fetchNextPage, refetch, view]);
  /** No visualizador, recarregar a visão filtrada tiraria a foto aberta do lugar. */
  const canExtend = useCallback(() => view === "all" || !stale.current, [view]);

  return { query, photos, apply, undo, remove, loadMore, canExtend };
}
