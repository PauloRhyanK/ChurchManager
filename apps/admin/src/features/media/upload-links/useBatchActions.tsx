import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/kit";
import { libraryErrorMessage, libraryKeys } from "../library/api";
import { uploadLinksApi } from "./api";
import { BatchReviewDialog } from "./BatchReviewDialog";
import type { BatchDecision, UploadBatch } from "./types";

const files = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "arquivo" : "arquivos"}`;

/** Recusa por arquivo em uso: a frase da API com os títulos, para a pessoa saber quais. */
function removeError(err: unknown): string {
  const message = libraryErrorMessage(err);
  const data = axios.isAxiosError(err) ? (err.response?.data as { assets?: { title: string }[] } | undefined) : undefined;
  const titles = data?.assets?.map((a) => a.title) ?? [];
  if (!titles.length) return message;
  const shown = titles.slice(0, 10).join(", ");
  return `${message} Em uso: ${shown}${titles.length > 10 ? ` e mais ${titles.length - 10}` : ""}.`;
}

/** Aprovar tudo, recusar tudo e apagar um lote, com os diálogos; a lista e a página do lote usam o mesmo. */
export function useBatchActions(onDeleted?: () => void) {
  const qc = useQueryClient();
  const [batch, setBatch] = useState<UploadBatch | null>(null);
  const [mode, setMode] = useState<BatchDecision>("APPROVE");
  const [reviewing, setReviewing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: libraryKeys.all });

  const review = (target: UploadBatch, decision: BatchDecision) => {
    setBatch(target);
    setMode(decision);
    setReviewing(true);
  };

  const dialogs = (
    <>
      <BatchReviewDialog
        batch={batch}
        mode={mode}
        open={reviewing}
        onOpenChange={setReviewing}
        onDone={(updated) => {
          refresh();
          toast.success(`${mode === "APPROVE" ? "Aprovado" : "Recusado"}: ${files(updated)}.`);
        }}
      />
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={batch ? `Apagar o envio de ${batch.senderName}?` : "Apagar o lote?"}
        description="Somem todos os arquivos do lote, inclusive os já aprovados, e os dados de quem enviou. Não tem volta."
        confirmLabel="Apagar tudo"
        destructive
        onConfirm={async () => {
          if (!batch) return;
          try {
            await uploadLinksApi.removeBatch(batch.id);
          } catch (err) {
            throw new Error(removeError(err));
          }
          onDeleted?.();
          refresh();
          toast.success("Lote apagado.");
        }}
      />
    </>
  );

  return {
    approve: (target: UploadBatch) => review(target, "APPROVE"),
    reject: (target: UploadBatch) => review(target, "REJECT"),
    remove: (target: UploadBatch) => {
      setBatch(target);
      setRemoving(true);
    },
    dialogs,
  };
}
