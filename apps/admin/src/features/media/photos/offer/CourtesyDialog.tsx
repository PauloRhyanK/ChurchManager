import { toast } from "sonner";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Textarea } from "@/components/ui/textarea";
import { photosErrorMessage } from "../api";
import { photoCount } from "../labels";
import { offerApi } from "./api";
import type { PackageRow } from "./types";

const schema = z.object({ note: z.string().trim().min(3, "Informe o motivo.").max(255, "Use até 255 caracteres.") });
type Values = z.infer<typeof schema>;

interface CourtesyDialogProps {
  albumId: string;
  /** `null` = fechado. */
  row: PackageRow | null;
  onClose: () => void;
  onDone: () => void;
}

/** Libera um pacote sem contribuição; o motivo fica registrado. */
export function CourtesyDialog({ albumId, row, onClose, onDone }: CourtesyDialogProps) {
  return (
    <SideSheetForm<Values, Values>
      open={row !== null}
      onOpenChange={(open) => !open && onClose()}
      title={row ? `Cortesia: ${row.member.name}` : "Cortesia"}
      description={row ? `Libera ${photoCount(row.photos)} sem contribuição e avisa a pessoa.` : undefined}
      schema={schema}
      defaultValues={{ note: "" }}
      submitLabel="Liberar"
      onSubmit={async ({ note }) => {
        if (!row) return;
        try {
          await offerApi.courtesy(albumId, row.id, note);
        } catch (err) {
          onDone();
          throw new Error(photosErrorMessage(err));
        }
      }}
      onSuccess={() => {
        toast.success("Fotos liberadas.");
        onDone();
      }}
    >
      {(form) => (
        <FormRow control={form.control} name="note" label="Motivo">
          {(field) => <Textarea rows={3} maxLength={255} {...field} />}
        </FormRow>
      )}
    </SideSheetForm>
  );
}
