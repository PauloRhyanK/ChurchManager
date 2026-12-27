import { useQuery } from "@tanstack/react-query";
import { Check, Inbox, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { EmptyState, IconButton, PageShell } from "@/components/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { useMediaAccess } from "../access";
import { libraryErrorMessage, retryUnlessClientError } from "../library/api";
import { AssetReviewList } from "../library/AssetReviewList";
import { uploadLinkKeys, uploadLinksApi } from "./api";
import { BatchCounts } from "./BatchCard";
import { useBatchActions } from "./useBatchActions";

const BACK = { to: "/midia/acervo/recebidos", label: "Recebidos" };

/** `/midia/acervo/recebidos/:id`: um lote, com o aceite guardado e a moderação arquivo a arquivo. */
export default function ReceivedBatchPage() {
  const { id = "" } = useParams();
  const { isTeam, isAdmin } = useMediaAccess();
  const navigate = useNavigate();
  const actions = useBatchActions(() => navigate(BACK.to, { replace: true }));
  const { data: batch, error } = useQuery({
    queryKey: [...uploadLinkKeys.batches, id],
    queryFn: () => uploadLinksApi.batch(id),
    retry: retryUnlessClientError,
  });

  if (!batch) {
    return (
      <PageShell title="Recebidos" icon={Inbox} back={BACK}>
        {error ? <EmptyState icon={Inbox} title={libraryErrorMessage(error)} /> : <Skeleton className="h-40 rounded-xl" />}
      </PageShell>
    );
  }

  return (
    <PageShell
      title={batch.senderName}
      icon={Inbox}
      back={BACK}
      actions={
        <>
          {isTeam && batch.counts.inReview > 0 && (
            <>
              <IconButton icon={Check} label="Aprovar tudo" variant="outline" onClick={() => actions.approve(batch)} />
              <IconButton icon={X} label="Recusar tudo" variant="outline" onClick={() => actions.reject(batch)} />
            </>
          )}
          {isAdmin && (
            <IconButton
              icon={Trash2}
              label="Apagar o lote"
              variant="outline"
              className="text-destructive"
              onClick={() => actions.remove(batch)}
            />
          )}
        </>
      }
    >
      <section className="space-y-4 rounded-xl border bg-card p-4">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Info label="Link">{batch.link.title}</Info>
          <Info label="Coleção">{batch.collection.name}</Info>
          <Info label="Enviado em">{formatDate(batch.createdAt, "datetime")}</Info>
          {isAdmin && <Info label="Contato">{batch.senderContact ?? "Não informado"}</Info>}
        </dl>
        <BatchCounts counts={batch.counts} />
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Aceite de {formatDate(batch.consentAt, "datetime")}</summary>
          <p className="mt-2 whitespace-pre-line">{batch.consentText}</p>
        </details>
      </section>
      <AssetReviewList
        uploadBatchId={batch.id}
        onOpen={(asset, ids) =>
          navigate(`/midia/acervo/${asset.id}`, { state: { ids, search: `?uploadBatchId=${batch.id}&status=IN_REVIEW` } })
        }
      />
      {actions.dialogs}
    </PageShell>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}
