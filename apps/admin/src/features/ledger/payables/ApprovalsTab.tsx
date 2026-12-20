import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, ThumbsUp, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { useInvalidateLedger, type LedgerEntry } from "../shared";
import { PAYABLES_KEY, payablesApi } from "./api";

const rejectSchema = z.object({ reason: z.string().trim().min(1, "Informe o motivo da rejeição.").max(255, "Máximo de 255 caracteres.") });

/** Despesas acima do limite aguardando aprovação. */
export function ApprovalsTab() {
  const { can } = usePermissions();
  const canDecide = can("FINANCIAL_ADMIN", "EDIT");
  const invalidate = useInvalidateLedger();
  const query = useQuery({ queryKey: [...PAYABLES_KEY, "approvals"], queryFn: payablesApi.approvals });
  const [approving, setApproving] = useState<LedgerEntry | null>(null);
  const [rejecting, setRejecting] = useState<LedgerEntry | null>(null);

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando" />
      </div>
    );
  }
  if (query.isError) return <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(query.error)} />;
  const items = query.data?.items ?? [];
  if (!items.length) {
    return <EmptyState title="Nada para aprovar" description="As despesas acima do limite configurado aparecem aqui." icon={ThumbsUp} />;
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {items.length} despesa(s) aguardando · <strong className="tabular-nums text-foreground">{formatCents(query.data?.totalCents ?? 0)}</strong>
      </p>
      <div className="overflow-hidden rounded-lg border bg-card">
        {items.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-3 first:border-t-0">
            <div className="min-w-0 flex-1 basis-56">
              <p className="truncate text-sm font-medium">{e.description}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[e.contactName, e.categoryName, e.accountName, e.dueDate ? `vence ${formatDate(e.dueDate)}` : null, e.createdByName ? `lançada por ${e.createdByName}` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="font-medium tabular-nums text-red-700">− {formatCents(e.amountCents)}</span>
            {canDecide && (
              <span className="flex">
                <IconButton icon={Check} label="Aprovar" className="text-emerald-700" onClick={() => setApproving(e)} />
                <IconButton icon={X} label="Rejeitar" className="text-red-700" onClick={() => setRejecting(e)} />
              </span>
            )}
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={approving !== null}
        onOpenChange={(o) => !o && setApproving(null)}
        title="Aprovar esta despesa?"
        description={approving ? `${approving.description} — ${formatCents(approving.amountCents)}. Depois de aprovada, ela pode ser paga.` : undefined}
        confirmLabel="Aprovar"
        onConfirm={async () => {
          await payablesApi.approve(approving!.id);
          await invalidate();
          toast.success("Despesa aprovada.");
        }}
      />

      <SideSheetForm
        open={rejecting !== null}
        onOpenChange={(o) => !o && setRejecting(null)}
        title="Rejeitar despesa"
        description={rejecting ? `${rejecting.description} — ${formatCents(rejecting.amountCents)}. Despesa rejeitada não pode ser paga.` : undefined}
        schema={rejectSchema}
        defaultValues={{ reason: "" }}
        onSubmit={async (v) => {
          await payablesApi.reject(rejecting!.id, v.reason);
          await invalidate();
        }}
        onSuccess={() => toast.success("Despesa rejeitada.")}
        submitLabel="Rejeitar"
        width="sm"
      >
        {(f) => (
          <FormRow control={f.control} name="reason" label="Motivo">
            {(field) => <Textarea {...field} rows={3} maxLength={255} placeholder="Ex.: valor acima do orçado" />}
          </FormRow>
        )}
      </SideSheetForm>
    </div>
  );
}
