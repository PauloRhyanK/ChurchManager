import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderUp, ListX, RotateCcw, Trash2, Upload, User, WifiOff, X } from "lucide-react";
import { useRef, useState, type DragEvent, type InputHTMLAttributes } from "react";
import { toast } from "sonner";
import { ConfirmDialog, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { fileKey, pickFiles } from "../../public/upload/pick-files";
import type { UseMediaUpload } from "../../upload/useMediaUpload";
import { photosApi, photosErrorMessage } from "../api";
import { photoCount } from "../labels";
import { photoKeys, type Album, type AlbumPhoto } from "../types";
import { filesFromDrop, visibleFiles } from "./folder-files";

const ACCEPT = "image/jpeg,image/png,image/webp";
/** Espelham os limites da API, que confere de novo. */
const RULES = { acceptVideo: false, limits: { imageBytes: 64 * 1024 * 1024, videoBytes: 0 }, maxFiles: 3000 };
/** Frase da API para a foto repetida: a fila só guarda o texto do erro. */
const DUPLICATE_MESSAGE = "Já estava no álbum.";
const REFUSED_SHOWN = 5;

/** Envio em lote, o que falhou e quem enviou. A fila vem da página, para continuar ao trocar de aba. */
export function UploadTab({ album, upload }: { album: Album; upload: UseMediaUpload }) {
  const { canUpload } = album.permissions;
  const { counts } = album;
  const failedQuery = useQuery({
    // O número na chave: quando muda, a lista busca de novo.
    queryKey: [...photoKeys.photos(album.id), "failed", counts.failed],
    queryFn: () => photosApi.photos(album.id, { view: "failed", limit: 100 }),
    enabled: counts.failed > 0,
  });
  const failed = counts.failed > 0 ? (failedQuery.data?.items ?? []) : [];
  return (
    <div className="space-y-6">
      {canUpload && <DropArea upload={upload} />}
      <AlbumProgress album={album} upload={upload} />
      <Queue upload={upload} received={new Set(failed.map((p) => p.asset.id))} />
      {failed.length > 0 && <FailedPhotos album={album} items={failed} />}
      {!!album.photographers?.length && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Quem enviou</h2>
          <ul className="flex flex-wrap gap-2">
            {album.photographers.map((p) => (
              <li key={p.id ?? p.name} className="flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-sm">
                <User className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {p.name}
                <span className="tabular-nums text-muted-foreground">{photoCount(p.photos)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function DropArea({ upload }: { upload: UseMediaUpload }) {
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);

  const enqueue = (files: File[]) => {
    // A mesma pasta solta duas vezes durante o envio: o que já está na fila não entra de novo.
    const taken = new Set(
      upload.items
        .filter((i) => i.state !== "canceled" && i.state !== "failed" && i.state !== "done")
        .map((i) => fileKey({ name: i.name, size: i.sizeBytes })),
    );
    const picked = pickFiles(files, RULES, taken, RULES.maxFiles);
    setRefused(picked.refused);
    if (picked.accepted.length) upload.add(picked.accepted);
    else if (picked.repeated) toast.info("Essas fotos já estão na fila.");
    else if (!picked.refused.length) toast.info("Nenhuma foto encontrada.");
  };
  const onDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    try {
      enqueue(await filesFromDrop(e.dataTransfer));
    } catch {
      toast.error("Não foi possível ler a pasta. Confira o cartão e solte de novo.");
    }
  };
  const input = (props: InputHTMLAttributes<HTMLInputElement>) => ({
    type: "file",
    multiple: true,
    className: "hidden",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = visibleFiles(e.target.files ?? []);
      e.target.value = "";
      enqueue(files);
    },
    ...props,
  });

  return (
    <div className="space-y-2">
      <section
        aria-label="Soltar fotos"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void onDrop(e)}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-card px-6 py-10 text-center transition-colors",
          dragging && "border-primary bg-primary/5",
        )}
      >
        <div className="flex flex-wrap justify-center gap-2">
          <Button className="gap-2" onClick={() => filesRef.current?.click()}>
            <Upload className="h-4 w-4" aria-hidden="true" /> Enviar fotos
          </Button>
          <Button variant="outline" className="gap-2" onClick={() => folderRef.current?.click()}>
            <FolderUp className="h-4 w-4" aria-hidden="true" /> Escolher pasta
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">ou solte aqui as fotos ou a pasta do cartão · JPEG, PNG ou WebP</p>
        <input ref={filesRef} aria-label="Fotos" {...input({ accept: ACCEPT })} />
        <input ref={folderRef} aria-label="Pasta de fotos" {...input({ webkitdirectory: "" } as InputHTMLAttributes<HTMLInputElement>)} />
      </section>
      {refused.length > 0 && (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">
              {refused.length === 1 ? "1 arquivo ficou de fora" : `${refused.length} arquivos ficaram de fora`}
            </p>
            <ul className="text-xs">
              {refused.slice(0, REFUSED_SHOWN).map((text) => (
                <li key={text} className="truncate" title={text}>
                  {text}
                </li>
              ))}
              {refused.length > REFUSED_SHOWN && <li>e mais {refused.length - REFUSED_SHOWN}</li>}
            </ul>
          </div>
          <IconButton icon={X} label="Fechar" className="h-7 w-7 flex-none" onClick={() => setRefused([])} />
        </div>
      )}
    </div>
  );
}

/** "412 de 450 enviadas · 37 processando", com a barra. */
function AlbumProgress({ album, upload }: { album: Album; upload: UseMediaUpload }) {
  const { photos, processing } = album.counts;
  const waiting = upload.items.filter((i) => i.state === "queued" || i.state === "uploading" || i.state === "paused").length;
  const total = photos + waiting;
  if (total === 0) return null;
  const n = (value: number) => value.toLocaleString("pt-BR");
  return (
    <div className="space-y-2">
      <p className="text-sm tabular-nums" role="status">
        {waiting > 0 ? `${n(photos)} de ${n(total)} enviadas` : `${n(photos)} ${photos === 1 ? "enviada" : "enviadas"}`}
        {processing > 0 && ` · ${n(processing)} processando`}
      </p>
      {(waiting > 0 || processing > 0) && (
        <Progress value={(100 * (photos - processing)) / total} className="h-1.5" aria-label="Andamento do álbum" />
      )}
    </div>
  );
}

/**
 * Só o que pede atenção: o que está subindo agora, o que falhou e quantas eram repetidas. `received`:
 * arquivos que já estão na lista de falhas do álbum.
 */
function Queue({ upload, received }: { upload: UseMediaUpload; received: ReadonlySet<string> }) {
  const { items, online, retry, cancel, clearFinished } = upload;
  const duplicates = items.filter((i) => i.state === "failed" && i.error === DUPLICATE_MESSAGE);
  const active = items.filter((i) => i.state === "uploading" || i.state === "paused");
  const failed = items.filter(
    (i) => i.state === "failed" && i.error !== DUPLICATE_MESSAGE && !(i.assetId && received.has(i.assetId)),
  );
  const queued = items.filter((i) => i.state === "queued");

  return (
    <>
      {!online && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
        >
          <WifiOff className="h-4 w-4 flex-none" aria-hidden="true" />
          Sem conexão. O envio continua quando a rede voltar.
        </p>
      )}
      {duplicates.length > 0 && (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-sm text-muted-foreground">
          <span className="flex-1">
            {duplicates.length === 1 ? "1 foto já estava no álbum." : `${duplicates.length.toLocaleString("pt-BR")} fotos já estavam no álbum.`}
          </span>
          <IconButton
            icon={ListX}
            label="Limpar"
            className="h-7 w-7"
            onClick={() => {
              duplicates.forEach((i) => cancel(i.localId));
              clearFinished();
            }}
          />
        </p>
      )}
      {active.length + failed.length + queued.length > 0 && (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {[...active, ...failed].map((item) => (
              <li key={item.localId} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm" title={item.name}>
                    {item.name}
                  </p>
                  {item.state === "failed" ? (
                    <p className="text-xs text-destructive">{item.error}</p>
                  ) : (
                    <Progress value={item.progress} className="h-1.5" aria-label={`Progresso de ${item.name}`} />
                  )}
                </div>
                {item.state === "failed" && <IconButton icon={RotateCcw} label="Tentar de novo" onClick={() => retry(item.localId)} />}
                <IconButton icon={X} label="Cancelar envio" onClick={() => cancel(item.localId)} />
              </li>
            ))}
            {queued.length > 0 && (
              <li className="flex items-center gap-3 px-4 py-2.5 text-sm text-muted-foreground">
                <span className="flex-1 tabular-nums">{photoCount(queued.length)} na fila</span>
                <IconButton icon={X} label="Cancelar as que faltam" onClick={() => queued.forEach((i) => cancel(i.localId))} />
              </li>
            )}
          </ul>
        </div>
      )}
    </>
  );
}

/** Fotos que chegaram, mas não puderam ser processadas. */
function FailedPhotos({ album, items }: { album: Album; items: AlbumPhoto[] }) {
  const qc = useQueryClient();
  const [removing, setRemoving] = useState<AlbumPhoto | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id) });
    void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) });
  };
  const reprocess = useMutation({
    mutationFn: (photoId: string) => photosApi.reprocess(album.id, photoId),
    onError: (err) => toast.error(photosErrorMessage(err)),
    onSettled: refresh,
  });
  const { canCurate } = album.permissions;

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">
        Falharam <span className="tabular-nums text-muted-foreground">{album.counts.failed.toLocaleString("pt-BR")}</span>
      </h2>
      <ul className="divide-y rounded-xl border bg-card">
        {items.map((photo) => (
          <li key={photo.id} className="flex items-center gap-2 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm" title={photo.asset.originalName}>
                {photo.asset.originalName}
              </p>
              <p className="text-xs text-destructive">{photo.asset.processingError ?? "Não foi possível processar o arquivo."}</p>
            </div>
            {canCurate && (
              <>
                <IconButton
                  icon={RotateCcw}
                  label="Tentar de novo"
                  disabled={reprocess.isPending}
                  onClick={() => reprocess.mutate(photo.id)}
                />
                <IconButton icon={Trash2} label="Remover" onClick={() => setRemoving(photo)} />
              </>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remover a foto?"
        description="O arquivo enviado é apagado. Não tem volta."
        confirmLabel="Remover"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          try {
            await photosApi.batch(album.id, [removing.id], "DELETE");
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          } finally {
            refresh();
          }
        }}
      />
    </section>
  );
}
