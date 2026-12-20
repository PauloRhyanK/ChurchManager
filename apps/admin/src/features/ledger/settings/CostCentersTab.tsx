import { useQuery } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Landmark, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DataTable, FormRow, IconButton, SideSheetForm, StatusBadge, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { COST_CENTER_KIND_LABELS, LEDGER_KEY, ledgerApi, useInvalidateLedger, type LedgerCostCenter } from "../shared";

const centerSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(120, "Máximo de 120 caracteres."),
  code: z.string().max(20, "Máximo de 20 caracteres."),
  kind: z.enum(["GENERAL", "MINISTRY", "BRANCH", "EVENT", "CELL", "PROJECT"]),
});
type CenterValues = z.infer<typeof centerSchema>;

/** Centros de custo para ratear lançamentos. */
export function CostCentersTab() {
  const invalidate = useInvalidateLedger();
  const [showArchived, setShowArchived] = useState(false);
  const {
    data = [],
    isLoading,
    error,
    refetch,
  } = useQuery({ queryKey: [...LEDGER_KEY, "cost-centers", showArchived], queryFn: () => ledgerApi.costCenters(showArchived) });
  const [editing, setEditing] = useState<LedgerCostCenter | "new" | null>(null);

  async function toggle(c: LedgerCostCenter) {
    try {
      if (c.archived) await ledgerApi.restoreCostCenter(c.id);
      else await ledgerApi.archiveCostCenter(c.id);
      await invalidate();
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  const columns: DataTableColumn<LedgerCostCenter>[] = [
    { id: "name", header: "Nome", primary: true, cell: (c) => <span className={cn("font-medium", c.archived && "text-muted-foreground")}>{c.name}</span> },
    { id: "kind", header: "Tipo", cell: (c) => COST_CENTER_KIND_LABELS[c.kind] },
    { id: "code", header: "Código", cell: (c) => c.code ?? "—", hideOnMobile: true },
    { id: "state", header: "Situação", cell: (c) => <StatusBadge label={c.archived ? "Arquivado" : "Ativo"} tone={c.archived ? "neutral" : "success"} /> },
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      className: "w-24",
      cell: (c) => (
        <span className="flex justify-end">
          <IconButton icon={Pencil} label="Editar" onClick={() => setEditing(c)} />
          <IconButton icon={c.archived ? ArchiveRestore : Archive} label={c.archived ? "Restaurar" : "Arquivar"} onClick={() => void toggle(c)} />
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch id="cc-archived" checked={showArchived} onCheckedChange={setShowArchived} />
          <label htmlFor="cc-archived">Mostrar arquivados</label>
        </div>
        <Button className="gap-2" onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Novo centro de custo
        </Button>
      </div>
      <DataTable
        columns={columns}
        rowKey={(c) => c.id}
        data={data}
        isLoading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        empty={{ title: "Nenhum centro de custo", description: "Use para ratear despesas entre ministérios, eventos ou projetos.", icon: Landmark }}
      />
      {editing && (
        <SideSheetForm<CenterValues, CenterValues>
          open
          onOpenChange={(o) => !o && setEditing(null)}
          title={editing === "new" ? "Novo centro de custo" : "Editar centro de custo"}
          schema={centerSchema}
          defaultValues={{
            name: editing === "new" ? "" : editing.name,
            code: editing === "new" ? "" : (editing.code ?? ""),
            kind: editing === "new" ? "GENERAL" : editing.kind,
          }}
          onSubmit={async (v) => {
            const body = { name: v.name, code: v.code.trim() || null, kind: v.kind };
            if (editing === "new") await ledgerApi.createCostCenter(body);
            else await ledgerApi.updateCostCenter(editing.id, body);
            await invalidate();
          }}
          onSuccess={() => toast.success("Centro de custo salvo.")}
          width="sm"
        >
          {(form) => (
            <>
              <FormRow control={form.control} name="name" label="Nome">
                {(f) => <Input {...f} maxLength={120} placeholder="Ex.: Louvor, Retiro 2027" />}
              </FormRow>
              <FormRow control={form.control} name="kind" label="Tipo">
                {(f) => (
                  <Select value={f.value} onValueChange={f.onChange}>
                    <SelectTrigger aria-label="Tipo">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(COST_CENTER_KIND_LABELS).map(([k, label]) => (
                        <SelectItem key={k} value={k}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
              <FormRow control={form.control} name="code" label="Código (opcional)">
                {(f) => <Input {...f} maxLength={20} />}
              </FormRow>
            </>
          )}
        </SideSheetForm>
      )}
    </div>
  );
}
