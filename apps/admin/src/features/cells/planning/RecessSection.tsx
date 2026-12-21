import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plane, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, DateField, EmptyState, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { cellKeys, type RecessItem } from "../shared/types";

const schema = z
  .object({ startDate: z.string().min(1, "Informe o início."), endDate: z.string().min(1, "Informe o fim."), reason: z.string() })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { path: ["endDate"], message: "O fim não pode ser antes do início." });
type Values = z.infer<typeof schema>;

/** Recesso da célula (`cellId`) ou o recesso geral da igreja (`cellId = null`). */
export function RecessSection({ cellId, canEdit, general }: { cellId: string | null; canEdit: boolean; general?: boolean }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RecessItem | null>(null);
  const q = useQuery({ queryKey: cellKeys.recess(cellId), queryFn: () => cellsApi.recesses(cellId) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: cellKeys.recess(cellId) });
    void qc.invalidateQueries({ queryKey: ["cells", "calendar"] });
    void qc.invalidateQueries({ queryKey: cellKeys.generalCalendar });
    void qc.invalidateQueries({ queryKey: cellKeys.list });
    void qc.invalidateQueries({ queryKey: cellKeys.mine });
  };
  const remove = useMutation({
    mutationFn: (rid: string) => cellsApi.deleteRecess(cellId, rid),
    onSuccess: () => {
      refresh();
      toast.success("Recesso removido.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-prose text-sm text-muted-foreground">
          {general
            ? "Períodos em que nenhuma célula se reúne (feriados, férias da igreja). Reunião em recesso não conta como atrasada."
            : "Períodos em que esta célula não se reúne. Reunião em recesso não conta como atrasada."}
        </p>
        {canEdit && (
          <Button className="gap-2" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar recesso
          </Button>
        )}
      </div>
      {q.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : (q.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="Nenhum recesso marcado" icon={Plane} compact />
      ) : (
        <ul className="divide-y rounded-lg border">
          {q.data?.items.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 p-3 text-sm">
              <span>
                <span className="font-medium">
                  {formatDate(r.startDate)} a {formatDate(r.endDate)}
                </span>
                {r.reason && <span className="block text-muted-foreground">{r.reason}</span>}
              </span>
              {canEdit && <IconButton icon={Trash2} label="Remover recesso" variant="ghost" size="icon" onClick={() => setRemoving(r)} />}
            </li>
          ))}
        </ul>
      )}
      <SideSheetForm<Values, Values>
        open={adding}
        onOpenChange={setAdding}
        title={general ? "Recesso geral da igreja" : "Recesso da célula"}
        schema={schema}
        defaultValues={{ startDate: "", endDate: "", reason: "" }}
        width="sm"
        onSubmit={(v) => cellsApi.createRecess(cellId, { startDate: v.startDate, endDate: v.endDate, reason: v.reason.trim() || null })}
        onSuccess={() => {
          refresh();
          toast.success("Recesso marcado.");
        }}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="startDate" label="Início">
              {(field) => <DateField {...field} className="sm:w-full" />}
            </FormRow>
            <FormRow control={form.control} name="endDate" label="Fim">
              {(field) => <DateField {...field} min={form.watch("startDate")} className="sm:w-full" />}
            </FormRow>
            <FormRow control={form.control} name="reason" label="Motivo (opcional)">
              {(field) => <Input autoComplete="off" {...field} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remover este recesso?"
        description="As reuniões desse período voltam a contar como previstas."
        confirmLabel="Remover"
        destructive
        onConfirm={() => removing && remove.mutateAsync(removing.id)}
      />
    </div>
  );
}
