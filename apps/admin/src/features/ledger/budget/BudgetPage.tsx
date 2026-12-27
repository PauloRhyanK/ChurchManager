import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, PauseCircle, Plus, Target, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, EntityTabs, FormRow, IconButton, PageShell, SideSheetForm, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents } from "@/lib/format";
import { useInvalidateLedger } from "../shared";
import { BUDGET_KEY, budgetApi, type BudgetSummary } from "./api";
import { GridEditor } from "./GridEditor";
import { TrackingView } from "./TrackingView";

const NONE = "__none__";

const newSchema = z.object({
  year: z.string().regex(/^\d{4}$/, "Informe o ano."),
  name: z.string().max(120),
  branchId: z.string(),
  copyFromBudgetId: z.string(),
});
type NewValues = z.infer<typeof newSchema>;

function NewBudgetSheet({ open, onOpenChange, year, budgets, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; year: number; budgets: BudgetSummary[]; onCreated: (id: string, year: number) => void }) {
  const invalidate = useInvalidateLedger();
  const branches = useQuery({ queryKey: [...BUDGET_KEY, "branches"], queryFn: budgetApi.branches, enabled: open });
  return (
    <SideSheetForm<NewValues, NewValues>
      open={open}
      onOpenChange={onOpenChange}
      title="Novo orçamento"
      description="Um orçamento por ano (e por filial, se quiser). Só um fica ativo."
      schema={newSchema}
      defaultValues={{ year: String(year), name: "", branchId: "", copyFromBudgetId: "" }}
      submitLabel="Criar"
      onSubmit={async (v) => {
        const r = await budgetApi.create({ year: Number(v.year), name: v.name.trim() || undefined, branchId: v.branchId || undefined, copyFromBudgetId: v.copyFromBudgetId || undefined });
        await invalidate();
        onCreated(r.id, Number(v.year));
        toast.success("Orçamento criado.");
      }}
    >
      {(form) => (
        <div className="space-y-4">
          <FormRow control={form.control} name="year" label="Ano">
            {(f) => <Input {...f} inputMode="numeric" maxLength={4} />}
          </FormRow>
          <FormRow control={form.control} name="name" label="Nome (opcional)">
            {(f) => <Input {...f} maxLength={120} placeholder={`Orçamento ${form.watch("year")}`} />}
          </FormRow>
          {(branches.data?.length ?? 0) > 0 && (
            <FormRow control={form.control} name="branchId" label="Filial (opcional)" description="Vazio = a igreja toda.">
              {(f) => (
                <Select value={f.value || NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)}>
                  <SelectTrigger aria-label="Filial">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Igreja toda</SelectItem>
                    {branches.data!.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormRow>
          )}
          {budgets.length > 0 && (
            <FormRow control={form.control} name="copyFromBudgetId" label="Copiar valores de (opcional)">
              {(f) => (
                <Select value={f.value || NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)}>
                  <SelectTrigger aria-label="Copiar de">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Começar em branco</SelectItem>
                    {budgets.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} ({b.year})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormRow>
          )}
        </div>
      )}
    </SideSheetForm>
  );
}

export default function BudgetPage() {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const canAdmin = can("FINANCIAL_ADMIN", "EDIT");
  const invalidate = useInvalidateLedger();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const list = useQuery({ queryKey: [...BUDGET_KEY, "list"], queryFn: () => budgetApi.list() });
  const all = list.data ?? [];
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, ...all.map((b) => b.year)])].sort((a, b) => b - a);
  const ofYear = all.filter((b) => b.year === year);
  const current = ofYear.find((b) => b.id === selected) ?? ofYear.find((b) => b.status === "ACTIVE") ?? ofYear[0];

  useEffect(() => {
    if (current && current.id !== selected) setSelected(current.id);
  }, [current, selected]);

  const grid = useQuery({
    queryKey: [...BUDGET_KEY, "grid", current?.id],
    queryFn: () => budgetApi.grid(current!.id),
    enabled: !!current,
  });

  const toggle = useMutation({
    mutationFn: () => (current!.status === "ACTIVE" ? budgetApi.deactivate(current!.id) : budgetApi.activate(current!.id)),
    onSuccess: async () => {
      await invalidate();
      toast.success(current?.status === "ACTIVE" ? "Orçamento desativado." : "Orçamento ativado: a visão geral já usa estes valores.");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <PageShell
      title="Orçamento"
      icon={Target}
      description="Planeje o ano por categoria e acompanhe o realizado."
      actions={
        <>
          <Select value={String(year)} onValueChange={(v) => { setYear(Number(v)); setSelected(""); }}>
            <SelectTrigger className="w-28" aria-label="Ano">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {ofYear.length > 1 && (
            <Select value={current?.id ?? ""} onValueChange={setSelected}>
              <SelectTrigger className="w-56" aria-label="Orçamento">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ofYear.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                    {b.branchName ? ` · ${b.branchName}` : ""}
                    {b.status === "ACTIVE" ? " ✓" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canEdit && (
            <IconButton icon={Plus} label="Novo orçamento" variant="outline" onClick={() => setCreating(true)} />
          )}
          {current && canAdmin && (
            <Button size="sm" variant={current.status === "ACTIVE" ? "outline" : "default"} className="gap-2" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
              {current.status === "ACTIVE" ? <PauseCircle className="h-4 w-4" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              {current.status === "ACTIVE" ? "Desativar" : "Ativar"}
            </Button>
          )}
          {current && canEdit && current.status !== "ACTIVE" && (
            <IconButton icon={Trash2} label="Excluir orçamento" variant="outline" onClick={() => setDeleting(true)} />
          )}
        </>
      }
    >
      {list.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : !current ? (
        <EmptyState
          title={`Nenhum orçamento em ${year}`}
          description="Crie o orçamento, preencha os valores mês a mês e ative para acompanhar."
          icon={ClipboardList}
          action={canEdit ? <Button onClick={() => setCreating(true)}>Criar orçamento {year}</Button> : undefined}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StatusBadge label={current.status === "ACTIVE" ? "Ativo" : "Rascunho"} tone={current.status === "ACTIVE" ? "success" : "neutral"} />
            <span className="font-medium text-foreground">{current.name}</span>
            {current.branchName && <span>· {current.branchName}</span>}
            <span>
              · Entradas {formatCents(current.incomeCents)} · Saídas {formatCents(current.expenseCents)}
            </span>
          </div>
          {grid.isLoading || !grid.data ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <EntityTabs
              tabs={[
                { value: "acompanhamento", label: "Acompanhamento", icon: Target, content: <TrackingView grid={grid.data} /> },
                { value: "planejamento", label: "Planejamento", icon: ClipboardList, content: <GridEditor grid={grid.data} canEdit={canEdit} /> },
              ]}
            />
          )}
        </>
      )}
      <NewBudgetSheet open={creating} onOpenChange={setCreating} year={year} budgets={all} onCreated={(id, y) => { setYear(y); setSelected(id); }} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Excluir este orçamento?"
        description="A grade de valores será apagada. Os lançamentos não mudam."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          await budgetApi.remove(current!.id);
          setSelected("");
          await invalidate();
          toast.success("Orçamento excluído.");
        }}
      />
    </PageShell>
  );
}
