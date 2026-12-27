import { toast } from "sonner";
import { z } from "zod";
import { FormRow, PhoneField, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { useMediaAccess } from "../access";
import { approvalsApi } from "./api";
import { contactChanges } from "./approval-helpers";
import type { Deliverable, SendPreview } from "./types";
import { useApprovalChanges } from "./use-approval-changes";

const schema = z.object({
  name: z.string().trim().max(255, "O nome deve ter no máximo 255 caracteres."),
  phone: z.string().refine((v) => v === "" || v.length >= 10, "Informe o DDD e o número."),
  email: z.string().trim().max(255).email("Informe um e-mail válido.").or(z.literal("")),
});

interface SendForApprovalDialogProps {
  taskId: string;
  version: Deliverable;
  preview: SendPreview;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Quem vai aprovar, na ordem, com o contato do aprovador externo para corrigir antes de confirmar. */
export function SendForApprovalDialog({ taskId, version, preview, open, onOpenChange }: SendForApprovalDialogProps) {
  const { isAdmin } = useMediaAccess();
  const change = useApprovalChanges(taskId);
  const requester = preview.steps.find((s) => s.approverType === "REQUESTER");
  const before = { name: requester?.approverName ?? "", phone: requester?.approverPhone ?? "", email: requester?.approverEmail ?? "" };

  return (
    <SideSheetForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Enviar a versão ${version.version}`}
      description="Depois de enviada, a versão não muda mais."
      schema={schema}
      defaultValues={before}
      submitLabel="Enviar para aprovação"
      onSubmit={(values) => {
        const changes = contactChanges(before, { name: values.name || before.name, phone: values.phone, email: values.email });
        const contact = requester && Object.keys(changes).length > 0 ? { ...changes, name: values.name || before.name } : undefined;
        return change(() => approvalsApi.send(taskId, version.id, contact));
      }}
      onSuccess={() => toast.success(preview.noApprovers ? "Versão aprovada." : "Versão enviada para aprovação.")}
    >
      {(form) => (
        <>
          {preview.noApprovers ? (
            <p className="rounded-lg border bg-muted/50 px-3 py-2 text-sm">Sem aprovadores: a versão será aprovada na hora.</p>
          ) : (
            <ol aria-label="Quem vai aprovar" className="divide-y rounded-lg border text-sm">
              {preview.steps.map((s) => (
                <li key={s.stepOrder} className="flex gap-2 px-3 py-2">
                  <span className="tabular-nums text-muted-foreground">{s.stepOrder}.</span>
                  <span className="min-w-0 break-words font-medium">{s.approverName}</span>
                  {s.approverType === "REQUESTER" && <span className="ml-auto flex-none text-muted-foreground">por link</span>}
                </li>
              ))}
            </ol>
          )}
          {requester && (
            <fieldset className="space-y-4">
              <legend className="mb-2 text-sm font-semibold">Contato de quem aprova por link</legend>
              <FormRow control={form.control} name="name" label="Nome">
                {(field) => <Input {...field} maxLength={255} />}
              </FormRow>
              <FormRow control={form.control} name="phone" label="WhatsApp">
                {(field) => <PhoneField {...field} />}
              </FormRow>
              <FormRow
                control={form.control}
                name="email"
                label="E-mail"
                description={isAdmin ? undefined : "Telefone e e-mail em branco: vale o contato do pedido."}
              >
                {(field) => <Input {...field} type="email" />}
              </FormRow>
            </fieldset>
          )}
        </>
      )}
    </SideSheetForm>
  );
}
