import { Check, FolderOpen, ImageOff, Trash2, X } from "lucide-react";
import { IconButton, StatusBadge, type StatusTone } from "@/components/kit";
import { formatDate } from "@/lib/format";
import type { UploadBatch } from "./types";

const COUNTS: { key: keyof UploadBatch["counts"]; label: string; tone: StatusTone }[] = [
  { key: "inReview", label: "em moderação", tone: "warning" },
  { key: "approved", label: "no acervo", tone: "success" },
  { key: "rejected", label: "recusados", tone: "neutral" },
  { key: "processing", label: "processando", tone: "info" },
  { key: "uploading", label: "enviando", tone: "info" },
  { key: "failed", label: "com falha", tone: "danger" },
];

/** Contagens do lote, só as que não são zero. */
export function BatchCounts({ counts }: Pick<UploadBatch, "counts">) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {COUNTS.filter((c) => counts[c.key] > 0).map((c) => (
        <StatusBadge key={c.key} label={`${counts[c.key].toLocaleString("pt-BR")} ${c.label}`} tone={c.tone} />
      ))}
    </div>
  );
}

export interface BatchCardProps {
  batch: UploadBatch;
  access: { isTeam: boolean; isAdmin: boolean };
  onApprove: () => void;
  onReject: () => void;
  onOpen: () => void;
  onDelete: () => void;
}

/** Um lote recebido: miniaturas, quem enviou, por qual link, quando e o que falta decidir. */
export function BatchCard({ batch, access, onApprove, onReject, onOpen, onDelete }: BatchCardProps) {
  const canReview = access.isTeam && batch.counts.inReview > 0;
  return (
    <article className="flex flex-col gap-3 rounded-xl border bg-card p-4" aria-label={`Envio de ${batch.senderName}`}>
      <button type="button" onClick={onOpen} aria-label={`Abrir o envio de ${batch.senderName}`} className="grid grid-cols-4 gap-1.5">
        {batch.thumbs.length > 0 ? (
          batch.thumbs
            .slice(0, 4)
            .map((src) => <img key={src} src={src} alt="" loading="lazy" className="aspect-square w-full rounded-md bg-muted object-cover" />)
        ) : (
          <span className="col-span-4 flex h-16 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <ImageOff className="h-5 w-5" aria-hidden="true" />
          </span>
        )}
      </button>
      <div className="min-w-0 space-y-0.5">
        <h2 className="truncate font-semibold">{batch.senderName}</h2>
        {access.isAdmin && batch.senderContact && <p className="truncate text-sm">{batch.senderContact}</p>}
        <p className="truncate text-sm text-muted-foreground">{batch.link.title}</p>
        <p className="text-sm text-muted-foreground">{formatDate(batch.createdAt, "datetime")}</p>
      </div>
      <BatchCounts counts={batch.counts} />
      <div className="mt-auto flex justify-end border-t pt-2">
        {canReview && (
          <>
            <IconButton icon={Check} label="Aprovar tudo" className="text-emerald-700 dark:text-emerald-400" onClick={onApprove} />
            <IconButton icon={X} label="Recusar tudo" onClick={onReject} />
          </>
        )}
        <IconButton icon={FolderOpen} label="Abrir" onClick={onOpen} />
        {access.isAdmin && <IconButton icon={Trash2} label="Apagar o lote" className="text-destructive" onClick={onDelete} />}
      </div>
    </article>
  );
}
