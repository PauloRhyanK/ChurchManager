import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Loader2, Lock, LockOpen, Minus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useInvalidateLedger } from "../shared";
import { PAYABLES_KEY, payablesApi, type CloseCell } from "../payables/api";
import { MONTH_NAMES, MONTH_SHORT } from "../payables/dates";

const reopenSchema = z.object({ reason: z.string().trim().min(1, "Informe o motivo da reabertura.").max(255, "Máximo de 255 caracteres.") });

interface Target {
  accountId: string;
  accountName: string;
  month: number;
  cell: CloseCell;
}

/** Fechamento de período: conta × 12 meses, com histórico de fechamentos e reaberturas. */
export function ClosingTab() {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL_ADMIN", "EDIT");
  const invalidate = useInvalidateLedger();
  const [year, setYear] = useState(new Date().getFullYear());
  const [closing, setClosing] = useState<Target | null>(null);
  const [reopening, setReopening] = useState<Target | null>(null);
  const grid = useQuery({ queryKey: [...PAYABLES_KEY, "closes", year], queryFn: () => payablesApi.closeGrid(year) });
  const history = useQuery({ queryKey: [...PAYABLES_KEY, "closes-history"], queryFn: () => payablesApi.closeHistory({ limit: 20 }) });

  function cellView(accountId: string, accountName: string, c: CloseCell) {
    const target: Target = { accountId, accountName, month: c.month, cell: c };
    if (c.state === "FUTURE") {
      return <Minus className="mx-auto h-4 w-4 text-muted-foreground/40" aria-label="Futuro" />;
    }
    if (c.state === "CLOSED") {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => setReopening(target)}
              aria-label={`Reabrir ${MONTH_NAMES[c.month - 1]}`}
              className="mx-auto flex flex-col items-center rounded-md px-1 py-1 text-xs text-emerald-800 hover:bg-emerald-50 disabled:pointer-events-none"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span className="tabular-nums">{formatCents(c.closingBalanceCents ?? 0)}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            Fechado {c.closedAt ? `em ${formatDate(c.closedAt)}` : ""} {c.closedByName ? `por ${c.closedByName}` : ""}
            {canEdit ? ". Clique para reabrir." : ""}
          </TooltipContent>
        </Tooltip>
      );
    }
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <button
              type="button"
              disabled={!canEdit || !c.canClose}
              onClick={() => setClosing(target)}
              aria-label={`Fechar ${MONTH_NAMES[c.month - 1]}`}
              className={cn(
                "mx-auto flex flex-col items-center rounded-md px-1 py-1 text-xs",
                c.canClose ? "text-amber-800 hover:bg-amber-50" : "text-muted-foreground",
                (!canEdit || !c.canClose) && "pointer-events-none",
              )}
            >
              <LockOpen className="h-4 w-4" aria-hidden="true" />
              <span>{c.pendingApprovals ? `${c.pendingApprovals} p/ aprovar` : "aberto"}</span>
            </button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{c.blockReason ?? (canEdit ? "Em aberto. Clique para fechar o mês." : "Em aberto.")}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} label="Ano anterior" variant="outline" onClick={() => setYear((y) => y - 1)} />
          <span className="min-w-16 text-center text-sm font-medium tabular-nums">{year}</span>
          <IconButton icon={ChevronRight} label="Próximo ano" variant="outline" onClick={() => setYear((y) => y + 1)} />
        </div>
        <p className="text-xs text-muted-foreground">Mês fechado não aceita lançar, editar, pagar nem cancelar com data nele.</p>
      </div>

      {grid.isLoading ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando" />
        </div>
      ) : grid.isError ? (
        <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(grid.error)} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[56rem] border-collapse text-sm">
            <thead>
              <tr className="bg-muted/40 text-xs text-muted-foreground">
                <th className="sticky left-0 z-10 bg-muted px-3 py-2 text-left font-medium">Conta</th>
                {MONTH_SHORT.map((m) => (
                  <th key={m} className="px-1 py-2 text-center font-medium capitalize">
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.data?.accounts.map((a) => (
                <tr key={a.id} className="border-t">
                  <td className="sticky left-0 z-10 bg-card px-3 py-2 font-medium">{a.name}</td>
                  {a.months.map((c) => (
                    <td key={c.month} className="px-1 py-1.5 text-center align-middle">
                      {cellView(a.id, a.name, c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Histórico</h3>
        {history.data?.items.length ? (
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {history.data.items.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                {h.action === "CLOSE" ? <Lock className="h-4 w-4 text-emerald-700" aria-label="Fechamento" /> : <LockOpen className="h-4 w-4 text-amber-700" aria-label="Reabertura" />}
                <span className="font-medium">
                  {h.accountName} · {h.month ? MONTH_NAMES[h.month - 1] : ""} de {h.year}
                </span>
                {h.action === "CLOSE" && h.closingBalanceCents != null && <span className="tabular-nums text-muted-foreground">saldo {formatCents(h.closingBalanceCents)}</span>}
                {h.reason && <span className="text-muted-foreground">“{h.reason}”</span>}
                <span className="ml-auto text-xs text-muted-foreground">
                  {h.actorName} · {formatDate(h.createdAt, "datetime")}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum fechamento ainda.</p>
        )}
      </section>

      <ConfirmDialog
        open={closing !== null}
        onOpenChange={(o) => !o && setClosing(null)}
        title={closing ? `Fechar ${MONTH_NAMES[closing.month - 1]} de ${year}?` : "Fechar mês"}
        description={closing ? `${closing.accountName}: o saldo do fim do mês será gravado e não será mais possível lançar, editar, pagar ou cancelar com data nele, até reabrir.` : undefined}
        confirmLabel="Fechar mês"
        onConfirm={async () => {
          await payablesApi.closePeriod({ accountId: closing!.accountId, year, month: closing!.month });
          await invalidate();
          toast.success("Mês fechado.");
        }}
      />

      <SideSheetForm
        open={reopening !== null}
        onOpenChange={(o) => !o && setReopening(null)}
        title={reopening ? `Reabrir ${MONTH_NAMES[reopening.month - 1]} de ${year}` : "Reabrir mês"}
        description={reopening ? `${reopening.accountName}. A reabertura fica registrada no histórico.` : undefined}
        schema={reopenSchema}
        defaultValues={{ reason: "" }}
        onSubmit={async (v) => {
          await payablesApi.reopenPeriod({ accountId: reopening!.accountId, year, month: reopening!.month, reason: v.reason });
          await invalidate();
        }}
        onSuccess={() => toast.success("Mês reaberto.")}
        submitLabel="Reabrir mês"
        width="sm"
      >
        {(f) => (
          <FormRow control={f.control} name="reason" label="Motivo">
            {(field) => <Textarea {...field} rows={3} maxLength={255} placeholder="Ex.: correção de um pagamento em duplicidade" />}
          </FormRow>
        )}
      </SideSheetForm>
    </div>
  );
}
