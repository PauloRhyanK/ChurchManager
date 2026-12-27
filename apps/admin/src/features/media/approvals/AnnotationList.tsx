import { Check, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, IconButton } from "@/components/kit";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatInstant } from "./approval-helpers";
import type { AnnotationFocus, AnnotationMark } from "./AnnotatedFile";

export type ListedAnnotation = AnnotationMark & {
  authorName: string;
  body: string;
  createdAt: string;
  resolvedAt?: string | null;
};

interface AnnotationListProps<T extends ListedAnnotation> {
  annotations: T[];
  focus: AnnotationFocus;
  onFocus: (id: string) => void;
  /** Quem pode apagar cada um; sem `onDelete`, ninguém. */
  canDelete?: (a: T) => boolean;
  /** Rejeita com o motivo, que o diálogo mostra. */
  onDelete?: (a: T) => Promise<unknown>;
  /** Marca ou desmarca "resolvido"; ausente para quem não mexe na demanda. */
  onResolve?: (a: T, resolved: boolean) => void;
}

/** Comentários de um arquivo, com o mesmo número do ponto na imagem. */
export function AnnotationList<T extends ListedAnnotation>({ annotations, focus, onFocus, canDelete, onDelete, onResolve }: AnnotationListProps<T>) {
  const [removing, setRemoving] = useState<T | null>(null);
  if (annotations.length === 0) return <p className="text-sm text-muted-foreground">Nenhum comentário.</p>;
  return (
    <>
      <ol aria-label="Comentários" className="space-y-2">
        {annotations.map((a, i) => (
          <li
            key={a.id}
            className={cn("rounded-lg border bg-card p-2.5 text-sm", focus?.id === a.id && "border-primary", a.resolvedAt && "opacity-60")}
          >
            <div className="flex items-start gap-2">
              <button type="button" className="min-w-0 flex-1 space-y-1 text-left" onClick={() => onFocus(a.id)}>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/10 px-1 font-semibold text-primary">
                    {i + 1}
                  </span>
                  <span className="font-medium text-foreground">{a.authorName}</span>
                  {a.timeSeconds !== null && <span className="tabular-nums">{formatInstant(a.timeSeconds)}</span>}
                  <time dateTime={a.createdAt}>{formatDate(a.createdAt, "datetime")}</time>
                </span>
                <span className={cn("block whitespace-pre-wrap break-words", a.resolvedAt && "line-through")}>{a.body}</span>
              </button>
              <span className="flex flex-none">
                {onResolve && (
                  <IconButton
                    icon={a.resolvedAt ? RotateCcw : Check}
                    label={a.resolvedAt ? "Reabrir" : "Resolver"}
                    className="h-7 w-7"
                    onClick={() => onResolve(a, !a.resolvedAt)}
                  />
                )}
                {onDelete && canDelete?.(a) && (
                  <IconButton icon={Trash2} label="Apagar comentário" className="h-7 w-7" onClick={() => setRemoving(a)} />
                )}
              </span>
            </div>
          </li>
        ))}
      </ol>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Apagar comentário?"
        confirmLabel="Apagar"
        destructive
        onConfirm={() => onDelete!(removing!)}
      />
    </>
  );
}
