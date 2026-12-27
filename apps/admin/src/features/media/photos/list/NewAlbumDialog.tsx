import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Church, Loader2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { DateField, EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, toDateInputValue } from "@/lib/format";
import { existingAlbumId, photosApi, photosErrorMessage } from "../api";
import { photoKeys, type AlbumSource } from "../types";

/** Novo álbum a partir de um culto ou evento recente (um toque cria) ou avulso. */
export function NewAlbumDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90dvh] flex-col"
        // O foco no título do álbum avulso abriria o teclado do celular por cima dos cultos.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Novo álbum</DialogTitle>
          <DialogDescription>Escolha o culto ou o evento das fotos.</DialogDescription>
        </DialogHeader>
        {/* Fechar desmonta: cada abertura começa limpa e com a lista atual. */}
        <DialogBody />
      </DialogContent>
    </Dialog>
  );
}

function DialogBody() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const sources = useQuery({ queryKey: photoKeys.sources, queryFn: photosApi.sources });
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => toDateInputValue(new Date()));
  const openAlbum = (id: string) => navigate(`/midia/fotos/${id}`);

  const create = useMutation({
    mutationFn: photosApi.create,
    onSuccess: (album) => {
      void qc.invalidateQueries({ queryKey: photoKeys.albums });
      openAlbum(album.id);
    },
    onError: (err) => {
      // Outra pessoa criou o álbum deste culto enquanto a lista estava aberta: vai para ele.
      const existing = existingAlbumId(err);
      if (existing) openAlbum(existing);
      else toast.error(photosErrorMessage(err));
    },
  });

  return (
    <div className="min-h-0 space-y-5 overflow-y-auto p-1">
      {sources.isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14 rounded-lg" />
          ))}
        </div>
      ) : sources.isError ? (
        <EmptyState
          compact
          title="Não foi possível carregar os cultos"
          action={
            <Button size="sm" variant="outline" onClick={() => void sources.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      ) : sources.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum culto ou evento nos últimos dias.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {sources.data.map((source) => (
            <SourceRow
              key={`${source.type}-${source.id}`}
              source={source}
              disabled={create.isPending}
              creating={create.isPending && create.variables === source}
              onCreate={() => create.mutate(source)}
              onOpen={openAlbum}
            />
          ))}
        </ul>
      )}
      <form
        className="space-y-3 border-t pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ title, date });
        }}
      >
        <p className="text-sm font-medium">Álbum avulso</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div className="space-y-1.5">
            <Label htmlFor="album-title">Título</Label>
            <Input id="album-title" maxLength={160} placeholder="Batismo na praia" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="album-date">Data</Label>
            <DateField id="album-date" value={date} onChange={setDate} />
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={create.isPending || !title.trim() || !date}>
            Criar álbum
          </Button>
        </div>
      </form>
    </div>
  );
}

interface SourceRowProps {
  source: AlbumSource;
  disabled: boolean;
  creating: boolean;
  onCreate: () => void;
  onOpen: (albumId: string) => void;
}

function SourceRow({ source, disabled, creating, onCreate, onOpen }: SourceRowProps) {
  const { albumId } = source;
  const Icon = source.type === "EVENT" ? CalendarDays : Church;
  // Culto tem um álbum só; evento pode ter mais de um.
  const canCreate = !albumId || source.type === "EVENT";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      <Icon className="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={source.title}>
          {source.title}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDate(source.date)}
          {source.startTime && ` · ${source.startTime}`}
        </p>
      </div>
      <div className="flex flex-none gap-1">
        {albumId && (
          <Button size="sm" variant="outline" onClick={() => onOpen(albumId)}>
            Abrir
          </Button>
        )}
        {canCreate && (
          <Button size="sm" variant={albumId ? "ghost" : "default"} disabled={disabled} onClick={onCreate}>
            {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {albumId ? "Novo álbum" : "Criar"}
          </Button>
        )}
      </div>
    </li>
  );
}
