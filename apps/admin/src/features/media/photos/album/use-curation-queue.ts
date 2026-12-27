import { useIsFetching, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Paged } from "@/components/kit";
import { photosApi, photosErrorMessage } from "../api";
import { photoKeys, type AlbumPhoto, type AlbumPhotoView } from "../types";
import { applyOp, type CurationOp } from "./curation-state";

type PhotoPages = InfiniteData<Paged<AlbumPhoto>, number>;
interface Entry {
  id: number;
  op: CurationOp;
  /** Visão em que a ação foi feita. */
  view: AlbumPhotoView;
  /** A API já gravou. */
  saved: boolean;
}

export interface CurationQueue {
  /** Ações que a tela já mostra e as consultas ainda podem não trazer, na ordem. */
  ops: CurationOp[];
  /** Há ação ainda não gravada. */
  pending: boolean;
  /** `false` se a API recusou. */
  send: (op: CurationOp, view: AlbumPhotoView) => Promise<boolean>;
  /** Espera a fila gravar; `false` se alguma ação foi recusada enquanto esperava. */
  flush: () => Promise<boolean>;
}

/**
 * Fila da curadoria: uma ação por vez, na ordem. Mora na página do álbum, porque concluir e encerrar
 * precisam esperar por ela: um destaque ainda na fila seria apagado pelo encerramento.
 *
 * A ação fica por cima do que as consultas trazem até ser gravada e não haver busca em curso: uma
 * página pedida antes dela chega com a foto como era.
 */
export function useCurationQueue(albumId: string): CurationQueue {
  const qc = useQueryClient();
  const key = useMemo(() => photoKeys.photos(albumId), [albumId]);
  const fetching = useIsFetching({ queryKey: key });
  const [entries, setEntries] = useState<Entry[]>([]);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const refused = useRef(0);
  const nextId = useRef(0);

  const send = useCallback(
    (op: CurationOp, view: AlbumPhotoView) => {
      const id = (nextId.current += 1);
      setEntries((list) => [...list, { id, op, view, saved: false }]);
      const result = chain.current.then(async () => {
        try {
          await photosApi.batch(albumId, op.ids, op.action, op.reason);
          setEntries((list) => list.map((e) => (e.id === id ? { ...e, saved: true } : e)));
          return true;
        } catch (err) {
          refused.current += 1;
          toast.error(photosErrorMessage(err));
          setEntries((list) => list.filter((e) => e.id !== id));
          void qc.invalidateQueries({ queryKey: key });
          return false;
        } finally {
          void qc.invalidateQueries({ queryKey: photoKeys.album(albumId) });
        }
      });
      chain.current = result;
      return result;
    },
    [albumId, key, qc],
  );

  const flush = useCallback(async () => {
    const before = refused.current;
    let waited: Promise<unknown>;
    do {
      waited = chain.current;
      await waited;
    } while (waited !== chain.current);
    return refused.current === before;
  }, []);

  // Sem busca em curso, o que foi gravado passa para as consultas e sai da frente.
  useEffect(() => {
    const firstPending = entries.findIndex((e) => !e.saved);
    const done = firstPending < 0 ? entries : entries.slice(0, firstPending);
    if (fetching > 0 || done.length === 0) return;
    qc.setQueriesData<PhotoPages>({ queryKey: key }, (data) =>
      data?.pages
        ? {
            ...data,
            pages: data.pages.map((page) => ({ ...page, items: page.items.map((p) => done.reduce((q, e) => applyOp(q, e.op), p)) })),
          }
        : data,
    );
    setEntries((list) => list.filter((e) => !done.includes(e)));
    // As outras visões buscam de novo ao abrir; a que já foi aberta desde então, agora.
    void qc.invalidateQueries({ queryKey: key, refetchType: "none" });
    void qc.refetchQueries({ queryKey: key, type: "active", predicate: (q) => done.some((e) => e.view !== q.queryKey[key.length]) });
  }, [entries, fetching, key, qc]);

  const ops = useMemo(() => entries.map((e) => e.op), [entries]);
  return { ops, pending: entries.some((e) => !e.saved), send, flush };
}
