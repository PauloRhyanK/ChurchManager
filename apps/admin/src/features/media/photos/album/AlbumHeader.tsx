import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, Droplets, Loader2, RotateCcw, Send, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, IconButton, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { useMediaAccess } from "../../access";
import { photosApi, photosErrorMessage } from "../api";
import { ALBUM_STATE, closeWarning, photoCount } from "../labels";
import { PublishDialog } from "../offer/PublishDialog";
import { offerKeys } from "../offer/types";
import { photoKeys, type Album, type AlbumStatus, type AlbumTransition } from "../types";
import type { CurationQueue } from "./use-curation-queue";

/** A ação da vez, por situação. */
const NEXT_ACTION: Partial<Record<AlbumStatus, { action: AlbumTransition; label: string }>> = {
  OPEN: { action: "close-uploads", label: "Fechar envio" },
  CURATION: { action: "finish-curation", label: "Concluir curadoria" },
  READY: { action: "reopen-curation", label: "Reabrir curadoria" },
};

interface AlbumHeaderProps {
  album: Album;
  /** Há envio em curso nesta aba. */
  uploading: boolean;
  curation: Pick<CurationQueue, "flush">;
}

/** Situação e ações do álbum, à direita do título. */
export function AlbumHeader({ album, uploading, curation }: AlbumHeaderProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isPhotos, isAdmin } = useMediaAccess();
  const [closing, setClosing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { canClose, canPublish } = album.permissions;

  const saved = (next: Album) => {
    qc.setQueryData(photoKeys.album(album.id), next);
    void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) });
    void qc.invalidateQueries({ queryKey: photoKeys.albums });
  };
  const onError = (err: unknown) => {
    toast.error(photosErrorMessage(err));
    void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) });
  };
  const transition = useMutation({
    mutationFn: (action: AlbumTransition) => photosApi.transition(album.id, action),
    onSuccess: saved,
    onError,
  });
  const rewatermark = useMutation({
    mutationFn: () => photosApi.rewatermark(album.id),
    onSuccess: ({ queued }) => {
      toast.success(queued ? `Refazendo a marca d'água de ${photoCount(queued)}.` : "Nenhuma foto para refazer agora.");
      void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) });
    },
    onError,
  });

  /** Só depois de gravada a curadoria: um destaque ainda na fila ficaria de fora (e seria apagado ao encerrar). */
  const afterCuration = async (work: () => unknown) => {
    setWaiting(true);
    try {
      if (await curation.flush()) await work();
    } catch (err) {
      onError(err);
    } finally {
      setWaiting(false);
    }
  };
  const go = (action: AlbumTransition) => void afterCuration(() => transition.mutate(action));
  const askToClose = () =>
    void afterCuration(async () => {
      // O aviso diz quantas fotos somem: a conta é a de agora.
      await qc.fetchQuery({ queryKey: photoKeys.album(album.id), queryFn: () => photosApi.get(album.id), staleTime: 0 });
      setClosing(true);
    });

  const next = isPhotos || isAdmin ? NEXT_ACTION[album.status] : undefined;
  const busy = transition.isPending || waiting || uploading;
  const empty = album.status === "OPEN" && album.permissions.canUpload && album.counts.photos + album.counts.uploading === 0;

  return (
    <>
      <StatusBadge {...statusProps(ALBUM_STATE, album.displayState)} />
      {empty && <IconButton icon={Trash2} label="Apagar álbum" disabled={busy} onClick={() => setRemoving(true)} />}
      {canClose && !empty && (
        <>
          <IconButton
            icon={Droplets}
            label="Refazer marca d'água"
            disabled={rewatermark.isPending || album.counts.photos === 0}
            onClick={() => rewatermark.mutate()}
          />
          <IconButton
            icon={Archive}
            label="Encerrar álbum"
            disabled={busy}
            className="text-destructive hover:text-destructive"
            onClick={askToClose}
          />
        </>
      )}
      {next && album.status === "CURATION" && (
        <IconButton icon={Undo2} label="Reabrir envio" disabled={busy} onClick={() => go("reopen-uploads")} />
      )}
      {next && (
        <Button
          className="gap-2"
          variant={album.status === "READY" ? "outline" : "default"}
          disabled={busy || (album.status === "OPEN" && album.counts.photos === 0)}
          onClick={() => go(next.action)}
        >
          {transition.isPending || waiting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : album.status === "READY" ? (
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Check className="h-4 w-4" aria-hidden="true" />
          )}
          {next.label}
        </Button>
      )}
      {canPublish && (
        <Button className="gap-2" disabled={busy} onClick={() => setPublishing(true)}>
          <Send className="h-4 w-4" aria-hidden="true" /> Publicar
        </Button>
      )}
      {publishing && (
        <PublishDialog
          album={album}
          onClose={() => setPublishing(false)}
          onPublished={(next) => {
            setPublishing(false);
            saved(next);
            void qc.invalidateQueries({ queryKey: offerKeys.album(album.id) });
          }}
          onRefused={() => void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) })}
        />
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Apagar o álbum?"
        description="Ele está vazio. Dá para criar outro do mesmo culto."
        confirmLabel="Apagar"
        destructive
        onConfirm={async () => {
          try {
            await photosApi.remove(album.id);
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          }
          void qc.invalidateQueries({ queryKey: photoKeys.albums });
          void qc.invalidateQueries({ queryKey: photoKeys.sources });
          navigate("/midia/fotos");
        }}
      />
      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title="Encerrar o álbum?"
        description={closeWarning(album.counts, album.status === "PUBLISHED")}
        confirmLabel="Encerrar"
        destructive
        onConfirm={async () => {
          try {
            saved(await photosApi.close(album.id));
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          }
          void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id) });
          void qc.invalidateQueries({ queryKey: offerKeys.album(album.id) });
        }}
      />
    </>
  );
}
