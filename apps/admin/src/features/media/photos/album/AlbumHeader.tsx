import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, Droplets, Loader2, RotateCcw, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, IconButton, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { useMediaAccess } from "../../access";
import { photosApi, photosErrorMessage } from "../api";
import { ALBUM_STATE, closeWarning, photoCount } from "../labels";
import { photoKeys, type Album, type AlbumStatus, type AlbumTransition } from "../types";

/** A ação da vez, por situação. */
const NEXT_ACTION: Partial<Record<AlbumStatus, { action: AlbumTransition; label: string }>> = {
  OPEN: { action: "close-uploads", label: "Fechar envio" },
  CURATION: { action: "finish-curation", label: "Concluir curadoria" },
  READY: { action: "reopen-curation", label: "Reabrir curadoria" },
};

/** Situação e ações do álbum, à direita do título. `uploading`: há envio em curso nesta aba. */
export function AlbumHeader({ album, uploading }: { album: Album; uploading: boolean }) {
  const qc = useQueryClient();
  const { isPhotos, isAdmin } = useMediaAccess();
  const [closing, setClosing] = useState(false);
  const { canClose } = album.permissions;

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

  const next = isPhotos || isAdmin ? NEXT_ACTION[album.status] : undefined;
  const busy = transition.isPending || uploading;

  return (
    <>
      <StatusBadge {...statusProps(ALBUM_STATE, album.displayState)} />
      {canClose && (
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
            onClick={() => setClosing(true)}
          />
        </>
      )}
      {next && album.status === "CURATION" && (
        <IconButton icon={Undo2} label="Reabrir envio" disabled={busy} onClick={() => transition.mutate("reopen-uploads")} />
      )}
      {next && (
        <Button
          className="gap-2"
          variant={album.status === "READY" ? "outline" : "default"}
          disabled={busy || (album.status === "OPEN" && album.counts.photos === 0)}
          onClick={() => transition.mutate(next.action)}
        >
          {transition.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : album.status === "READY" ? (
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Check className="h-4 w-4" aria-hidden="true" />
          )}
          {next.label}
        </Button>
      )}
      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title="Encerrar o álbum?"
        description={closeWarning(album.counts)}
        confirmLabel="Encerrar"
        destructive
        onConfirm={async () => {
          try {
            saved(await photosApi.close(album.id));
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          }
          void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id) });
        }}
      />
    </>
  );
}
