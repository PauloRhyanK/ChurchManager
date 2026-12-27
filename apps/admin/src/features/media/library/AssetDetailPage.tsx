import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Download,
  ImageDown,
  Lock,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, IconButton, PageShell, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { useMediaAccess } from "../access";
import { mediaApi } from "../api";
import { MEDIA_STATUS } from "../labels";
import type { MediaAsset } from "../types";
import { libraryApi, libraryErrorMessage, libraryKeys } from "./api";
import { AssetInfoForm } from "./AssetInfoForm";
import { AssetPreview } from "./AssetPreview";
import { BatchDialogs } from "./BatchDialogs";
import { startDownload } from "./download";
import { canOpenFull, neighbors } from "./library-rules";

const LIST = "/midia/acervo";

/** O que a lista manda ao abrir um arquivo (`LibraryPage`): a ordem do que estava carregado e a busca. */
interface FromList {
  ids: string[];
  search: string;
}

function fromList(state: unknown): FromList | null {
  const s = state as Partial<FromList> | null;
  if (!s || !Array.isArray(s.ids)) return null;
  return { ids: s.ids, search: typeof s.search === "string" ? s.search : "" };
}

/** As setas do teclado não trocam de arquivo enquanto a pessoa digita, escolhe, toca ou usa um diálogo. */
function keepsArrows(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest(
      "input, textarea, select, video, audio, [contenteditable]:not([contenteditable='false']), [role='dialog'], [role='alertdialog'], [role='listbox'], [role='menu']",
    )
  );
}

/** `/midia/acervo/:id` (tela 8): prévia à esquerda, dados à direita, ações no topo. Exige `MEDIA` `VIEW`. */
export default function AssetDetailPage() {
  const { can } = usePermissions();
  if (!can("MEDIA", "VIEW")) {
    return (
      <PageShell title="Arquivo" back={{ to: LIST, label: "Acervo" }}>
        <EmptyState icon={Lock} title="Você não tem permissão para ver o acervo." />
      </PageShell>
    );
  }
  return <AssetDetailView />;
}

function AssetDetailView() {
  const { id = "" } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isTeam, isAdmin } = useMediaAccess();
  const key = useMemo(() => [...libraryKeys.asset, id], [id]);
  const q = useQuery({ queryKey: key, queryFn: () => mediaApi.getAsset(id) });
  const asset = q.data;

  // Anterior e próximo percorrem a lista de onde a pessoa veio; aberto por link, não há setas.
  const from = useMemo(() => fromList(state), [state]);
  const near = useMemo(() => (from ? neighbors(from.ids, id) : null), [from, id]);
  const back = { to: `${LIST}${from?.search ?? ""}`, label: "Acervo" };
  const [dirty, setDirty] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const open = useCallback(
    (target: string) => {
      setDirty(false);
      navigate(`${LIST}/${target}`, { state });
    },
    [navigate, state],
  );
  const go = useCallback((target: string) => (dirty ? setLeaveTo(target) : open(target)), [dirty, open]);
  useEffect(() => {
    if (!near) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || keepsArrows(e.target)) return;
      const target = e.key === "ArrowLeft" ? near.prev : e.key === "ArrowRight" ? near.next : null;
      if (!target) return;
      e.preventDefault();
      go(target);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [near, go]);

  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<"approve" | "reject" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  /** Arquivo novo vindo da API: o detalhe na hora; lista, contagens e coleções em seguida. */
  const saved = (next: MediaAsset) => {
    qc.setQueryData(key, next);
    void qc.invalidateQueries({ queryKey: libraryKeys.all });
  };
  const act = async (run: () => Promise<MediaAsset | void>, done?: string) => {
    setBusy(true);
    try {
      const next = await run();
      if (next) saved(next);
      if (done) toast.success(done);
    } catch (err) {
      toast.error(libraryErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (q.isPending) {
    return (
      <PageShell title="Arquivo" back={back}>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]" aria-busy="true">
          <Skeleton className="aspect-[4/3] w-full rounded-xl" />
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      </PageShell>
    );
  }
  if (!asset) {
    return (
      <PageShell title="Arquivo" back={back}>
        <EmptyState
          title="Não foi possível abrir o arquivo"
          description={libraryErrorMessage(q.error)}
          action={
            <Button size="sm" onClick={() => void q.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      </PageShell>
    );
  }

  const full = canOpenFull(asset, { isAdmin });
  const deletable = asset.archivedAt !== null || asset.status === "REJECTED" || asset.status === "FAILED";
  const download = (variant: "original" | "web") =>
    act(async () => {
      startDownload((await libraryApi.download(asset.id, variant)).url);
    });
  const remove = async () => {
    try {
      await libraryApi.remove(asset.id);
    } catch (err) {
      // O diálogo mostra a mensagem; a do 409 vem da própria API.
      throw new Error(libraryErrorMessage(err));
    }
    toast.success("Arquivo excluído de vez.");
    qc.removeQueries({ queryKey: key });
    navigate(back.to);
    void qc.invalidateQueries({ queryKey: libraryKeys.all });
  };

  const actions = (
    <>
      {near && (
        <>
          <IconButton icon={ChevronLeft} label="Anterior" variant="outline" disabled={!near.prev} onClick={() => near.prev && go(near.prev)} />
          <IconButton icon={ChevronRight} label="Próximo" variant="outline" disabled={!near.next} onClick={() => near.next && go(near.next)} />
          <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        </>
      )}
      {full && <IconButton icon={Download} label="Baixar original" disabled={busy} onClick={() => void download("original")} />}
      {full && asset.urls.web && <IconButton icon={ImageDown} label="Baixar versão web" disabled={busy} onClick={() => void download("web")} />}
      {isTeam && asset.status === "IN_REVIEW" && (
        <>
          <IconButton icon={CircleCheck} label="Aprovar" disabled={busy} onClick={() => setReview("approve")} />
          <IconButton icon={CircleX} label="Recusar" disabled={busy} onClick={() => setReview("reject")} />
        </>
      )}
      {isTeam &&
        (asset.archivedAt ? (
          <IconButton icon={ArchiveRestore} label="Restaurar" disabled={busy} onClick={() => void act(() => libraryApi.restore(asset.id), "Arquivo restaurado.")} />
        ) : (
          <IconButton icon={Archive} label="Arquivar" disabled={busy} onClick={() => void act(() => libraryApi.archive(asset.id), "Arquivo arquivado.")} />
        ))}
      {isAdmin && asset.status === "FAILED" && (
        <IconButton
          icon={RefreshCw}
          label="Reprocessar"
          disabled={busy}
          onClick={() => void act(() => mediaApi.reprocessAsset(asset.id), "Arquivo enviado para reprocessar.")}
        />
      )}
      {isAdmin && deletable && (
        <IconButton
          icon={Trash2}
          label="Excluir de vez"
          disabled={busy}
          className="text-destructive hover:text-destructive"
          onClick={() => setConfirmDelete(true)}
        />
      )}
    </>
  );

  return (
    <PageShell title={asset.title} back={back} actions={actions}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-3">
          <AssetPreview key={asset.id} asset={asset} locked={!full} />
          {(asset.status !== "ACTIVE" || asset.archivedAt) && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {asset.status !== "ACTIVE" && <StatusBadge {...statusProps(MEDIA_STATUS, asset.status)} />}
              {asset.archivedAt && <StatusBadge label="Arquivado" tone="neutral" />}
              {asset.status === "FAILED" && asset.processingError && (
                <span className="text-muted-foreground">{asset.processingError}</span>
              )}
            </div>
          )}
        </div>
        <div className="space-y-6">
          <AssetInfoForm key={asset.id} asset={asset} onSaved={saved} onReload={() => void q.refetch()} onDirtyChange={setDirty} />
          <section className="space-y-2 border-t pt-4">
            <h2 className="text-sm font-medium">Usado em</h2>
            <EmptyState compact title="Ainda não foi usado." />
          </section>
        </div>
      </div>

      <BatchDialogs
        open={review}
        onClose={() => setReview(null)}
        assets={[asset]}
        onDone={(action) => {
          toast.success(action === "APPROVE" ? "Arquivo aprovado." : "Arquivo recusado.");
          void qc.invalidateQueries({ queryKey: libraryKeys.all });
        }}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Excluir de vez?"
        description="O arquivo e todas as versões dele serão apagados. Não dá para desfazer."
        confirmLabel="Excluir de vez"
        destructive
        onConfirm={remove}
      />
      <ConfirmDialog
        open={leaveTo !== null}
        onOpenChange={(next) => !next && setLeaveTo(null)}
        title="Descartar alterações?"
        description="O que você mudou neste arquivo e não salvou será perdido."
        confirmLabel="Descartar"
        cancelLabel="Continuar editando"
        destructive
        onConfirm={() => leaveTo && open(leaveTo)}
      />
    </PageShell>
  );
}
