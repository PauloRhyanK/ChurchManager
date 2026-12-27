import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Textarea } from "@/components/ui/textarea";
import { withLibraryError } from "../library/api";
import { CollectionSelect, UsageSelect } from "../library/BatchDialogs";
import { TagInput } from "../library/TagInput";
import type { MediaAssetUsage } from "../types";
import { uploadLinksApi } from "./api";
import type { BatchDecision, UploadBatch } from "./types";

/** O Radix não aceita valor vazio no seletor. */
const KEEP = "__keep__";

const approveSchema = z.object({ collectionId: z.string(), usage: z.string(), names: z.array(z.string()) });
type ApproveValues = z.infer<typeof approveSchema>;
const rejectSchema = z.object({
  reason: z.string().trim().min(1, "Informe o motivo da recusa.").max(255, "Use até 255 caracteres."),
});
type RejectValues = z.infer<typeof rejectSchema>;

export interface BatchReviewDialogProps {
  batch: UploadBatch | null;
  mode: BatchDecision;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Depois de gravar: quantos arquivos mudaram. */
  onDone: (updated: number) => void;
}

/** Aprovar ou recusar tudo o que o lote tem em moderação. */
export function BatchReviewDialog({ batch, mode, open, onOpenChange, onDone }: BatchReviewDialogProps) {
  const count = batch?.counts.inReview ?? 0;
  const common = {
    onOpenChange,
    description: batch ? `${batch.senderName} · ${count.toLocaleString("pt-BR")} em moderação` : undefined,
    onSuccess: (result: unknown) => onDone((result as { updated: number }).updated),
  };
  return (
    <>
      <SideSheetForm<ApproveValues, ApproveValues>
        {...common}
        open={open && mode === "APPROVE"}
        title="Aprovar tudo"
        schema={approveSchema}
        defaultValues={{ collectionId: KEEP, usage: KEEP, names: [] }}
        submitLabel="Aprovar tudo"
        onSubmit={(v) =>
          withLibraryError(() =>
            uploadLinksApi.reviewBatch(batch!.id, {
              decision: "APPROVE",
              collectionId: v.collectionId === KEEP ? "" : v.collectionId,
              usage: v.usage === KEEP ? "" : (v.usage as MediaAssetUsage),
              tagNames: v.names,
              reason: "",
            }),
          )
        }
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="collectionId" label="Coleção">
              {(field) => (
                <CollectionSelect
                  value={field.value}
                  onChange={field.onChange}
                  first={{ value: KEEP, label: "Manter a coleção do link" }}
                />
              )}
            </FormRow>
            <FormRow control={form.control} name="usage" label="Uso">
              {(field) => (
                <UsageSelect value={field.value} onChange={field.onChange} first={{ value: KEEP, label: "Manter o uso atual" }} />
              )}
            </FormRow>
            <FormRow control={form.control} name="names" label="Etiquetas">
              {(field) => <TagInput value={field.value} onChange={field.onChange} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<RejectValues, RejectValues>
        {...common}
        open={open && mode === "REJECT"}
        title="Recusar tudo"
        schema={rejectSchema}
        defaultValues={{ reason: "" }}
        submitLabel="Recusar tudo"
        onSubmit={(v) =>
          withLibraryError(() =>
            uploadLinksApi.reviewBatch(batch!.id, { decision: "REJECT", reason: v.reason, collectionId: "", usage: "", tagNames: [] }),
          )
        }
      >
        {(form) => (
          <FormRow
            control={form.control}
            name="reason"
            label="Motivo"
            description="Até 255 caracteres. Os arquivos recusados são apagados de vez depois de 30 dias."
          >
            {(field) => <Textarea rows={4} maxLength={255} {...field} />}
          </FormRow>
        )}
      </SideSheetForm>
    </>
  );
}
