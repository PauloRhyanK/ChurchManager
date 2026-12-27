import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, Loader2, Mail, ScanFace, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { photosErrorMessage } from "../api";
import type { Album } from "../types";
import { offerApi } from "./api";
import { plural } from "./labels";
import { offerKeys } from "./types";

interface PublishDialogProps {
  album: Album;
  onClose: () => void;
  onPublished: (album: Album) => void;
  /** A recusa pode ter mudado o álbum. */
  onRefused: () => void;
}

/** O que acontece ao publicar, antes de confirmar. */
export function PublishDialog({ album, onClose, onPublished, onRefused }: PublishDialogProps) {
  const [free, setFree] = useState(album.freeRelease);
  const summary = useQuery({ queryKey: offerKeys.summary(album.id), queryFn: () => offerApi.summary(album.id), staleTime: 0 });
  const publish = useMutation({
    mutationFn: async () => {
      // Antes de publicar: os pacotes já nascem liberados, e ninguém recebe pedido de contribuição.
      if (free !== album.freeRelease) await offerApi.setFree(album.id, free);
      return offerApi.publish(album.id);
    },
    onSuccess: (next) => {
      toast.success("Álbum publicado.");
      onPublished(next);
    },
    onError: (err) => {
      toast.error(photosErrorMessage(err));
      onRefused();
    },
  });
  const pending = album.recognition?.pending ?? 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !publish.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Publicar o álbum?</DialogTitle>
          <DialogDescription>Cada pessoa vê só as fotos em que aparece. Depois de publicar, a curadoria não reabre.</DialogDescription>
        </DialogHeader>
        {summary.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {photosErrorMessage(summary.error)}
          </p>
        ) : summary.isPending ? (
          <Skeleton className="h-24 rounded-lg" />
        ) : (
          <ul className="space-y-3 text-sm">
            <Line icon={Mail}>
              {`${summary.data.toNotify} de ${plural(summary.data.people, "pessoa", "pessoas")} ${summary.data.toNotify === 1 ? "recebe" : "recebem"} o aviso por e-mail`}
            </Line>
            <Line icon={ScanFace} strong={pending > 0}>
              {pending === 0
                ? "Nenhuma ligação esperando conferência"
                : `${plural(pending, "ligação ainda espera", "ligações ainda esperam")} conferência`}
            </Line>
            {album.closesAt && <Line icon={CalendarClock}>{`Oferta até ${formatDate(album.closesAt)}`}</Line>}
          </ul>
        )}
        <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <Label htmlFor="publicar-sem-custo">Álbum sem custo</Label>
          <Switch id="publicar-sem-custo" checked={free} disabled={publish.isPending} onCheckedChange={setFree} />
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" disabled={publish.isPending} onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={publish.isPending || !summary.data} onClick={() => publish.mutate()}>
            {publish.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Publicar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Line({ icon: Icon, strong, children }: { icon: LucideIcon; strong?: boolean; children: string }) {
  return (
    <li className={cn("flex items-center gap-3", strong && "font-medium text-amber-700 dark:text-amber-300")}>
      <Icon className="h-4 w-4 flex-none" aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}
