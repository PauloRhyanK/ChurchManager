import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, HandHeart, Images, Sparkles, Star, UploadCloud, UserSearch } from "lucide-react";
import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { EmptyState, EntityTabs, PageShell, type EntityTab } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { mediaApi } from "../../api";
import { retryUnlessClientError } from "../../library/api";
import { useMediaUpload, type UseMediaUpload } from "../../upload/useMediaUpload";
import { albumUploadBase, photosApi, photosErrorMessage } from "../api";
import { AlbumPeopleTab } from "../faces/AlbumPeopleTab";
import { OfferTab } from "../offer/OfferTab";
import { photoKeys, type Album, type AlbumDisplayState } from "../types";
import { AlbumHeader } from "./AlbumHeader";
import { ClosedView } from "./ClosedView";
import { CurationTab } from "./CurationTab";
import { LeaveGuard } from "./LeaveGuard";
import { UploadTab } from "./UploadTab";
import { useCurationQueue, type CurationQueue } from "./use-curation-queue";

const POLL_MS = 3000;
const CHANGING: AlbumDisplayState[] = ["PROCESSING", "RECOGNIZING", "CLOSING"];
const BACK = { to: "/midia/fotos", label: "Fotos do culto" };
/** A situação dos arquivos é a da Mídia inteira, não a do álbum. */
const UPLOAD_OPTIONS = { transport: { status: mediaApi.assetStatus } };

/** Abas do álbum. */
function albumTabs(album: Album, upload: UseMediaUpload, curation: CurationQueue): EntityTab[] {
  const offer: EntityTab = { value: "oferta", label: "Oferta", icon: HandHeart, content: <OfferTab album={album} />, hidden: !album.offer };
  if (album.status === "CLOSED") {
    return [
      { value: "destaques", label: "Destaques", icon: Star, content: <ClosedView album={album} /> },
      offer,
      {
        value: "retiradas",
        label: "Pedidos de retirada",
        icon: Flag,
        content: <CurationTab album={album} queue={curation} removalsOnly />,
        hidden: !album.permissions.canSettleRemovals || !album.offer?.removalRequests,
      },
    ];
  }
  return [
    { value: "envio", label: "Envio", icon: UploadCloud, content: <UploadTab album={album} upload={upload} /> },
    { value: "curadoria", label: "Curadoria", icon: Sparkles, content: <CurationTab album={album} queue={curation} /> },
    { value: "pessoas", label: "Pessoas", icon: UserSearch, content: <AlbumPeopleTab album={album} /> },
    offer,
  ];
}

/** `/midia/fotos/:id`. A `key` recomeça a fila de envio ao trocar de álbum. */
export default function AlbumPage() {
  const { id = "" } = useParams();
  return <AlbumContent key={id} id={id} />;
}

function AlbumContent({ id }: { id: string }) {
  const qc = useQueryClient();
  // A fila mora aqui: trocar de aba desmonta o conteúdo dela e não pode parar o envio.
  const upload = useMediaUpload(albumUploadBase(id), UPLOAD_OPTIONS);
  const { busy } = upload;
  const curation = useCurationQueue(id);
  const query = useQuery({
    queryKey: photoKeys.album(id),
    queryFn: () => photosApi.get(id),
    // Fechado o envio, a situação já não diz "Processando", mas ainda pode haver foto na fila.
    refetchInterval: ({ state: { data } }) =>
      busy || (data && (CHANGING.includes(data.displayState) || data.counts.processing > 0))
        ? POLL_MS
        : false,
    retry: retryUnlessClientError,
  });

  useEffect(() => {
    // Fim do lote: os números do álbum mudaram.
    if (busy) return () => void qc.invalidateQueries({ queryKey: photoKeys.album(id) });
  }, [busy, id, qc]);

  const album = query.data;
  if (!album) {
    return (
      <PageShell title="Álbum" icon={Images} back={BACK}>
        {query.isError ? (
          <EmptyState
            title={photosErrorMessage(query.error)}
            action={
              <Button variant="outline" onClick={() => void query.refetch()}>
                Tentar de novo
              </Button>
            }
          />
        ) : (
          <Skeleton className="h-64 rounded-xl" />
        )}
      </PageShell>
    );
  }

  const deadline =
    album.closesAt && (album.status === "READY" || album.status === "PUBLISHED")
      ? ` · ${album.status === "READY" ? "guardado" : "oferta"} até ${formatDate(album.closesAt)}`
      : "";
  return (
    <PageShell
      title={album.title}
      description={`${formatDate(album.date)}${deadline}`}
      icon={Images}
      back={BACK}
      actions={<AlbumHeader album={album} uploading={busy} curation={curation} />}
    >
      <LeaveGuard uploading={busy} saving={curation.pending} />
      {album.status === "CLOSED" && !album.offer?.packages ? <ClosedView album={album} /> : <EntityTabs tabs={albumTabs(album, upload, curation)} />}
    </PageShell>
  );
}
