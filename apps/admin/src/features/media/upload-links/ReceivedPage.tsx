import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { FolderOpen, Inbox, X } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { EmptyState, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useMediaAccess } from "../access";
import { libraryErrorMessage, retryUnlessClientError } from "../library/api";
import { AcervoTabs } from "./AcervoTabs";
import { uploadLinkKeys, uploadLinksApi } from "./api";
import { BatchCard } from "./BatchCard";
import { useBatchActions } from "./useBatchActions";

const PAGE_SIZE = 24;

/** `/midia/acervo/recebidos`: o que chegou pelos links, um cartão por pessoa que enviou. */
export default function ReceivedPage() {
  const { isTeam, isAdmin } = useMediaAccess();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const uploadLinkId = params.get("uploadLinkId") ?? "";
  const pending = params.get("pending") === "true";
  const actions = useBatchActions();

  const query: Record<string, string> = {};
  if (uploadLinkId) query.uploadLinkId = uploadLinkId;
  if (pending) query.pending = "true";
  const list = useInfiniteQuery({
    queryKey: [...uploadLinkKeys.batches, "list", query],
    queryFn: ({ pageParam }) => uploadLinksApi.batches({ ...query, page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
    retry: retryUnlessClientError,
  });
  const link = useQuery({
    queryKey: [...uploadLinkKeys.links, uploadLinkId],
    queryFn: () => uploadLinksApi.get(uploadLinkId),
    enabled: Boolean(uploadLinkId),
    retry: retryUnlessClientError,
  });

  const setParam = (name: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  // Um lote novo empurra os outros para a página seguinte: o repetido aparece uma vez só.
  const batches = [...new Map((list.data?.pages ?? []).flatMap((p) => p.items).map((b) => [b.id, b])).values()];

  return (
    <PageShell title="Acervo" icon={FolderOpen}>
      <AcervoTabs active="recebidos" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Switch id="received-pending" checked={pending} onCheckedChange={(on) => setParam("pending", on ? "true" : null)} />
          <Label htmlFor="received-pending" className="font-normal">
            Só em moderação
          </Label>
        </div>
        {uploadLinkId && (
          <Button variant="secondary" size="sm" className="max-w-full gap-2" onClick={() => setParam("uploadLinkId", null)}>
            <span className="truncate">{link.data?.title ?? "Um link"}</span>
            <X className="h-4 w-4 flex-none" aria-hidden="true" />
            <span className="sr-only">Tirar o filtro do link</span>
          </Button>
        )}
      </div>

      {list.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : list.isError && batches.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={libraryErrorMessage(list.error)}
          action={
            <Button variant="outline" onClick={() => void list.refetch()}>
              Tentar novamente
            </Button>
          }
        />
      ) : batches.length === 0 ? (
        <EmptyState icon={Inbox} title={pending ? "Nada esperando moderação" : "Nada recebido ainda"} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {batches.map((batch) => (
              <BatchCard
                key={batch.id}
                batch={batch}
                access={{ isTeam, isAdmin }}
                onApprove={() => actions.approve(batch)}
                onReject={() => actions.reject(batch)}
                onOpen={() => navigate(`/midia/acervo/recebidos/${batch.id}`)}
                onDelete={() => actions.remove(batch)}
              />
            ))}
          </div>
          {list.hasNextPage && (
            <div className="flex justify-center">
              <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                Carregar mais
              </Button>
            </div>
          )}
        </>
      )}
      {actions.dialogs}
    </PageShell>
  );
}
