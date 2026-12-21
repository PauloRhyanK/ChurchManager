import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Lock } from "lucide-react";
import { EmptyState } from "@/components/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { MediaAsset } from "../types";
import { libraryApi, retryUnlessClientError } from "./api";
import { KIND_ICONS } from "./kind-icons";

/** O link de tocar vale 1 hora: pede outro um pouco antes. */
const PLAY_STALE_MS = 50 * 60 * 1000;
const FRAME = "flex min-h-64 items-center justify-center overflow-hidden rounded-xl border bg-muted";

export interface AssetPreviewProps {
  asset: MediaAsset;
  /** Restrito para quem não é da coordenação: nem versão web, nem tocar. */
  locked: boolean;
}

/**
 * Esquerda do detalhe: a versão web da imagem (ou a miniatura); vídeo e áudio tocam no navegador; os
 * demais mostram ícone e nome. Restrito sem coordenação: a miniatura com o cadeado por cima.
 */
export function AssetPreview({ asset, locked }: AssetPreviewProps) {
  if (locked) return <LockedPreview asset={asset} />;
  if (asset.kind === "VIDEO" || asset.kind === "AUDIO") return <PlayerPreview asset={asset} />;
  return <ImagePreview asset={asset} />;
}

function LockedPreview({ asset }: { asset: MediaAsset }) {
  const [broken, setBroken] = useState(false);
  const thumb = !broken ? asset.urls.thumb : null;
  if (!thumb) return <EmptyState icon={Lock} title="Arquivo restrito à coordenação" className="min-h-64" />;
  return (
    <div className={cn(FRAME, "relative")}>
      <img src={thumb} alt={asset.title} className="max-h-[70vh] w-full object-contain" onError={() => setBroken(true)} />
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-black/60 px-4 py-3 text-sm font-medium text-white">
        <Lock className="h-4 w-4 flex-none" aria-hidden="true" />
        Arquivo restrito à coordenação
      </div>
    </div>
  );
}

function ImagePreview({ asset }: { asset: MediaAsset }) {
  // Versão web; se faltar ou quebrar, a miniatura; depois, o ícone.
  const sources = [asset.urls.web, asset.urls.thumb].filter((u): u is string => !!u);
  const [failed, setFailed] = useState(0);
  const src = sources[failed];
  if (!src) return <FilePreview asset={asset} />;
  return (
    <div className={FRAME}>
      <img src={src} alt={asset.title} className="max-h-[70vh] w-full object-contain" onError={() => setFailed((n) => n + 1)} />
    </div>
  );
}

function PlayerPreview({ asset }: { asset: MediaAsset }) {
  // Fora das chaves do acervo: salvar o arquivo não troca o link nem reinicia o que está tocando.
  // Sem refazer ao voltar para a aba: link novo trocaria o `src` e o vídeo recomeçaria do zero.
  const play = useQuery({
    queryKey: ["media", "play", asset.id],
    queryFn: () => libraryApi.play(asset.id),
    staleTime: PLAY_STALE_MS,
    retry: retryUnlessClientError,
    refetchOnWindowFocus: false,
  });
  // O link expira: o erro ao tocar pede outro, uma vez, até voltar a tocar.
  const [retried, setRetried] = useState(false);
  const onError = () => {
    if (retried) return;
    setRetried(true);
    void play.refetch();
  };
  const onLoadedData = () => setRetried(false);

  if (play.isPending) return <Skeleton className="aspect-video w-full rounded-xl" />;
  if (!play.data) return <FilePreview asset={asset} />;
  const url = play.data.url;
  if (asset.kind === "AUDIO") {
    return (
      <FilePreview asset={asset}>
        <audio key={url} src={url} controls preload="metadata" className="w-full" onError={onError} onLoadedData={onLoadedData} />
      </FilePreview>
    );
  }
  return (
    <div className={cn(FRAME, "bg-black")}>
      <video
        key={url}
        src={url}
        poster={asset.urls.thumb ?? undefined}
        controls
        preload="metadata"
        className="max-h-[70vh] w-full"
        onError={onError}
        onLoadedData={onLoadedData}
      />
    </div>
  );
}

function FilePreview({ asset, children }: { asset: MediaAsset; children?: ReactNode }) {
  const Icon = KIND_ICONS[asset.kind] ?? FileText;
  return (
    <div className={cn(FRAME, "flex-col gap-3 p-6 text-muted-foreground")}>
      <Icon className="h-12 w-12" aria-hidden="true" />
      <p className="max-w-full truncate text-sm" title={asset.originalName}>
        {asset.originalName}
      </p>
      {children}
    </div>
  );
}
