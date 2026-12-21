import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  CircleCheck,
  CircleX,
  Download,
  FolderInput,
  ShieldCheck,
  Tags,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { IconButton } from "@/components/kit";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMediaAccess } from "../access";
import type { MediaAsset } from "../types";
import { libraryApi, libraryKeys } from "./api";
import { BatchDialogs, type BatchDialogKind } from "./BatchDialogs";
import { downloadMany } from "./download";
import { MAX_BATCH, MAX_BATCH_DOWNLOAD } from "./library-rules";
import type { BatchAction } from "./types";

const DONE_VERB: Record<BatchAction, string> = {
  MOVE: "movido",
  ADD_TAGS: "atualizado",
  REMOVE_TAGS: "atualizado",
  SET_USAGE: "atualizado",
  SET_KIND: "atualizado",
  ARCHIVE: "arquivado",
  RESTORE: "restaurado",
  APPROVE: "aprovado",
  REJECT: "recusado",
};

/** "1 arquivo movido." / "3 arquivos movidos." */
function doneMessage(action: BatchAction, n: number): string {
  const s = n === 1 ? "" : "s";
  return `${n.toLocaleString("pt-BR")} arquivo${s} ${DONE_VERB[action]}${s}.`;
}

export interface SelectionBarProps {
  /** Os arquivos marcados; sem nenhum, a barra some. */
  selection: MediaAsset[];
  onClear: () => void;
  /** `review` (moderação): aprovar e recusar. `library`: etiquetar, mover, uso e arquivar. Baixar vale nos dois. */
  mode: "library" | "review";
  /** Visão dos arquivados: "restaurar" no lugar de "arquivar". */
  archived?: boolean;
  className?: string;
}

/**
 * Barra das ações sobre os arquivos marcados (só ícones com dica). As de lote pedem `MEDIA` `EDIT` e
 * até 200 arquivos; baixar vale para todos, até 20 por vez. Depois de um lote: aviso com quantos
 * mudaram, seleção limpa e lista, contagens e coleções atualizadas.
 */
export function SelectionBar({ selection, onClear, mode, archived = false, className }: SelectionBarProps) {
  const { isTeam, isAdmin } = useMediaAccess();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<BatchDialogKind | null>(null);
  const [busy, setBusy] = useState(false);
  const count = selection.length;
  if (count === 0) return null;

  /** Dica no lugar da ação quando há arquivos demais para o lote. */
  const overBatch = (label: string) => (count > MAX_BATCH ? `${label}: até ${MAX_BATCH} por vez` : undefined);

  const finish = (action: BatchAction, updated: number) => {
    toast.success(doneMessage(action, updated));
    onClear();
    void qc.invalidateQueries({ queryKey: libraryKeys.all });
  };

  const archive = async (action: "ARCHIVE" | "RESTORE") => {
    setBusy(true);
    try {
      const { updated } = await libraryApi.batch({ ids: selection.map((a) => a.id), action });
      finish(action, updated);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setBusy(true);
    try {
      const { done, skipped } = await downloadMany(selection, { isAdmin });
      const note = skipped ? ` ${skipped} ${skipped === 1 ? "pulado" : "pulados"} (restrito ou com erro).` : "";
      // A página só sabe que o download começou; o navegador pode ainda pedir permissão para vários.
      if (done === 0) toast.error(`Nenhum download iniciado.${note}`);
      else toast.success(`${done === 1 ? "1 download iniciado" : `${done} downloads iniciados`}.${note}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="toolbar"
      aria-label="Ações dos arquivos selecionados"
      className={cn(
        "sticky bottom-4 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl border bg-background/95 px-3 py-1.5 shadow-lg backdrop-blur",
        className,
      )}
    >
      <span className="px-1 text-sm font-medium tabular-nums" aria-live="polite">
        {count === 1 ? "1 selecionado" : `${count.toLocaleString("pt-BR")} selecionados`}
      </span>
      <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
      <BarAction
        icon={Download}
        label="Baixar"
        blocked={count > MAX_BATCH_DOWNLOAD ? `Baixe até ${MAX_BATCH_DOWNLOAD} por vez` : undefined}
        disabled={busy}
        onClick={() => void download()}
      />
      {isTeam && mode === "library" && (
        <>
          <BarAction icon={Tags} label="Etiquetar" blocked={overBatch("Etiquetar")} disabled={busy} onClick={() => setDialog("tags")} />
          <BarAction icon={FolderInput} label="Mover para coleção" blocked={overBatch("Mover")} disabled={busy} onClick={() => setDialog("move")} />
          <BarAction icon={ShieldCheck} label="Definir uso" blocked={overBatch("Definir uso")} disabled={busy} onClick={() => setDialog("usage")} />
          {archived ? (
            <BarAction icon={ArchiveRestore} label="Restaurar" blocked={overBatch("Restaurar")} disabled={busy} onClick={() => void archive("RESTORE")} />
          ) : (
            <BarAction icon={Archive} label="Arquivar" blocked={overBatch("Arquivar")} disabled={busy} onClick={() => void archive("ARCHIVE")} />
          )}
        </>
      )}
      {isTeam && mode === "review" && (
        <>
          <BarAction icon={CircleCheck} label="Aprovar" blocked={overBatch("Aprovar")} disabled={busy} onClick={() => setDialog("approve")} />
          <BarAction icon={CircleX} label="Recusar" blocked={overBatch("Recusar")} disabled={busy} onClick={() => setDialog("reject")} />
        </>
      )}
      <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
      <IconButton icon={X} label="Limpar seleção" disabled={busy} onClick={onClear} />

      <BatchDialogs open={dialog} onClose={() => setDialog(null)} assets={selection} onDone={finish} />
    </div>
  );
}

interface BarActionProps {
  icon: LucideIcon;
  label: string;
  /** Motivo de a ação estar fora de alcance: vira a dica e o botão não age (mas segue com dica). */
  blocked?: string;
  disabled?: boolean;
  onClick: () => void;
}

/** `aria-disabled` em vez de `disabled` quando bloqueado: botão desligado não mostra a dica. */
function BarAction({ icon, label, blocked, disabled, onClick }: BarActionProps) {
  return (
    <IconButton
      icon={icon}
      label={blocked ?? label}
      aria-disabled={blocked ? true : undefined}
      disabled={disabled}
      className={cn(blocked && "cursor-not-allowed opacity-50 hover:bg-transparent")}
      onClick={blocked ? undefined : onClick}
    />
  );
}
