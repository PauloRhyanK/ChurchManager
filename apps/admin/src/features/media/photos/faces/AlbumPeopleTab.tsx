import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight, EyeOff, Loader2, RotateCcw, ScanSearch, Trash2, Users, UserX } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, IconButton, PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { useMediaAccess } from "../../access";
import { photosErrorMessage } from "../api";
import { photoCount } from "../labels";
import { photoKeys, type Album } from "../types";
import { facesApi } from "./api";
import { canTagIn } from "./can-tag";
import { FaceCutout, MatchReview } from "./MatchReview";
import { faceKeys, type AlbumPerson, type Recognition } from "./types";

const POLL_MS = 3000;
const PAGE_SIZE = 50;
const isRunning = (r: Recognition | null | undefined) => r?.status === "INDEXING" || r?.status === "MATCHING";

/** Quem aparece nas fotos do álbum: andamento, conferência e pessoas encontradas. */
export function AlbumPeopleTab({ album }: { album: Album }) {
  const qc = useQueryClient();
  const { isPhotos, isAdmin } = useMediaAccess();
  const canWrite = isPhotos || isAdmin;
  const [open, setOpen] = useState<AlbumPerson["member"] | null>(null);
  const engine = useQuery({ queryKey: faceKeys.engine, queryFn: facesApi.engine });
  const recognition = useQuery({
    queryKey: faceKeys.recognition(album.id),
    queryFn: () => facesApi.recognition(album.id),
    refetchInterval: ({ state }) => (isRunning(state.data) ? POLL_MS : false),
  });
  const people = useQuery({ queryKey: faceKeys.people(album.id), queryFn: () => facesApi.people(album.id) });
  const rec = recognition.data;

  // Terminou (ou começou) uma rodada: situação do álbum, pessoas, ligações e selos mudaram.
  const running = isRunning(rec);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current === running) return;
    wasRunning.current = running;
    void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) });
    void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id) });
    void qc.invalidateQueries({ queryKey: faceKeys.people(album.id) });
    void qc.invalidateQueries({ queryKey: faceKeys.matches(album.id) });
  }, [album.id, qc, running]);

  if (recognition.isPending || people.isPending) return <Skeleton className="h-64 rounded-xl" />;
  const failure = recognition.error ?? people.error;
  if (failure || !people.data) {
    return (
      <EmptyState
        title={photosErrorMessage(failure)}
        action={
          <Button
            variant="outline"
            onClick={() => {
              void recognition.refetch();
              void people.refetch();
            }}
          >
            Tentar de novo
          </Button>
        }
      />
    );
  }

  const found = people.data.filter((p) => p.confirmed > 0);
  const enabled = engine.data?.enabled ?? false;
  return (
    <div className="space-y-6">
      {rec ? (
        <Progress album={album} rec={rec} canRetry={canWrite && enabled} />
      ) : (
        engine.isSuccess && (
          <Notice icon={<ScanSearch className="h-4 w-4" aria-hidden="true" />}>
            {enabled ? "O reconhecimento começa quando a curadoria é concluída." : "Reconhecimento desligado neste ambiente"}
          </Notice>
        )
      )}

      {rec && rec.status !== "INDEXING" && (
        <Section title="A conferir">
          <MatchReview
            albumId={album.id}
            canReview={canWrite}
            pendingOf={(memberId) => people.data.find((p) => p.member.id === memberId)?.pending ?? 0}
          />
        </Section>
      )}

      <Section title="Encontradas">
        {found.length === 0 ? (
          <EmptyState compact icon={Users} title="Ninguém ainda" />
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {found.map(({ member, confirmed }) => (
              <li key={member.id}>
                <button
                  type="button"
                  onClick={() => setOpen(member)}
                  className="flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <PersonAvatar name={member.name} photoUrl={member.referenceUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{member.name}</span>
                    <span className="text-xs text-muted-foreground">{photoCount(confirmed)}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {rec && rec.autoExcluded > 0 && (
        <Section title="Saíram da oferta sozinhas">
          <Link
            to="?aba=curadoria&filtro=autoExcluded"
            className="inline-flex items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm hover:bg-muted"
          >
            <EyeOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {photoCount(rec.autoExcluded)} com criança em destaque
            <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        </Section>
      )}

      {rec && isAdmin && rec.status !== "PURGED" && <IndexFooter albumId={album.id} rec={rec} />}
      {open && <PersonPhotos album={album} person={open} canRemove={canWrite && canTagIn(album.status)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Notice({ icon, action, children }: { icon: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div role="status" className="flex min-h-12 items-center gap-3 rounded-xl border bg-card px-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1 tabular-nums">{children}</span>
      {action}
    </div>
  );
}

function Progress({ album, rec, canRetry }: { album: Album; rec: Recognition; canRetry: boolean }) {
  const qc = useQueryClient();
  const retry = useMutation({
    mutationFn: () => facesApi.retry(album.id),
    onSuccess: (next) => qc.setQueryData(faceKeys.recognition(album.id), next),
    onError: (err) => toast.error(photosErrorMessage(err)),
    onSettled: () => void qc.invalidateQueries({ queryKey: photoKeys.album(album.id) }),
  });
  const { photos, members } = rec;
  const failed = photos.failed > 0 ? `${photoCount(photos.failed)} não ${photos.failed === 1 ? "pôde ser lida" : "puderam ser lidas"}` : null;
  const text = {
    INDEXING: `Lendo as fotos ${photos.indexed} de ${photos.total}`,
    MATCHING: `Procurando ${members.searched} de ${members.total} pessoas`,
    DONE: failed ?? `Concluído · ${photoCount(photos.indexed)} ${photos.indexed === 1 ? "lida" : "lidas"}`,
    FAILED: failed ?? "O reconhecimento falhou",
    PURGED: `Índice de rostos apagado${rec.purgedAt ? ` em ${formatDate(rec.purgedAt)}` : ""}`,
  }[rec.status];
  const running = isRunning(rec);
  const problem = !running && rec.status !== "PURGED" && (rec.status === "FAILED" || failed !== null);
  const retryable = problem && canRetry && (album.status === "READY" || album.status === "PUBLISHED");
  const Icon = running ? Loader2 : problem ? AlertTriangle : ScanSearch;
  return (
    <Notice
      icon={<Icon className={running ? "h-4 w-4 animate-spin" : problem ? "h-4 w-4 text-amber-600" : "h-4 w-4"} aria-hidden="true" />}
      action={retryable && <IconButton icon={RotateCcw} label="Tentar de novo" disabled={retry.isPending} onClick={() => retry.mutate()} />}
    >
      {text}
    </Notice>
  );
}

function IndexFooter({ albumId, rec }: { albumId: string; rec: Recognition }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  return (
    <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm text-muted-foreground">
      O índice de rostos será apagado em {formatDate(rec.indexExpiresAt)}
      <Button size="sm" variant="ghost" className="gap-2 text-destructive hover:text-destructive" onClick={() => setAsking(true)}>
        <Trash2 className="h-4 w-4" aria-hidden="true" /> Apagar índice agora
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Apagar o índice de rostos?"
        description="As caixas de rosto e as ligações ainda não conferidas somem. As confirmadas ficam. Não tem volta."
        confirmLabel="Apagar"
        destructive
        onConfirm={async () => {
          try {
            qc.setQueryData(faceKeys.recognition(albumId), await facesApi.purge(albumId));
          } catch (err) {
            throw new Error(photosErrorMessage(err));
          }
          void qc.invalidateQueries({ queryKey: faceKeys.album(albumId) });
          void qc.invalidateQueries({ queryKey: photoKeys.album(albumId) });
          void qc.invalidateQueries({ queryKey: photoKeys.photos(albumId) });
        }}
      />
    </footer>
  );
}

function PersonPhotos({ album, person, canRemove, onClose }: {
  album: Album;
  person: AlbumPerson["member"];
  canRemove: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: [...faceKeys.matches(album.id), "CONFIRMED", person.id],
    queryFn: ({ pageParam }) => facesApi.matches(album.id, { status: "CONFIRMED", memberId: person.id, page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
  const items = (query.data?.pages ?? []).flatMap((p) => p.items);
  const untag = useMutation({
    mutationFn: ({ photoId, matchId }: { photoId: string; matchId: string }) => facesApi.untag(album.id, photoId, matchId),
    onError: (err) => toast.error(photosErrorMessage(err)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: faceKeys.album(album.id) });
      void qc.invalidateQueries({ queryKey: photoKeys.photos(album.id) });
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogTitle>{person.name}</DialogTitle>
        <DialogDescription>Fotos confirmadas neste álbum</DialogDescription>
        {query.isPending ? (
          <Skeleton className="h-40 rounded-lg" />
        ) : query.isError ? (
          <EmptyState compact title={photosErrorMessage(query.error)} />
        ) : items.length === 0 ? (
          <EmptyState compact title="Nenhuma foto" />
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {items.map((item) => (
              <li key={item.id} className="relative flex aspect-square items-center justify-center overflow-hidden rounded-lg border bg-muted">
                <FaceCutout item={item} />
                {canRemove && (
                  <IconButton
                    icon={UserX}
                    label="Tirar desta foto"
                    disabled={untag.isPending}
                    className="absolute right-1 top-1 h-8 w-8 bg-black/50 text-white hover:bg-black/70 hover:text-white"
                    onClick={() => untag.mutate({ photoId: item.photo.id, matchId: item.id })}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {query.hasNextPage && (
          <Button variant="outline" className="mx-auto" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
            Carregar mais
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
