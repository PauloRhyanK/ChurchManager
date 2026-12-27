import { toast } from "sonner";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCents, formatDate } from "@/lib/format";
import { CategorySelect, ContactSelect, useInvalidateLedger, useLedgerLookups } from "../shared";
import { reconciliationApi, type ReconLine } from "./api";

const NONE = "__none__";

const schema = z.object({
  description: z.string().trim().min(1, "Informe a descrição.").max(255),
  categoryId: z.string().min(1, "Escolha a categoria."),
  costCenterId: z.string(),
  contactId: z.string(),
  notes: z.string().max(2000),
});
type Values = z.infer<typeof schema>;

export interface CreateEntrySheetProps {
  line: ReconLine | null;
  onOpenChange: (open: boolean) => void;
}

/** Cria o lançamento a partir da linha do extrato: nasce pago na data do banco e já conciliado. */
export function CreateEntrySheet({ line, onOpenChange }: CreateEntrySheetProps) {
  const invalidate = useInvalidateLedger();
  const { data: lookups } = useLedgerLookups();
  const income = (line?.amountCents ?? 0) >= 0;

  async function onSubmit(v: Values) {
    if (!line) return;
    await reconciliationApi.createEntry(line.id, {
      categoryId: v.categoryId,
      description: v.description,
      costCenterId: v.costCenterId || undefined,
      contactId: v.contactId || undefined,
      notes: v.notes || undefined,
    });
    await invalidate();
    toast.success("Lançamento criado e conciliado.");
  }

  return (
    <SideSheetForm<Values, Values>
      open={!!line}
      onOpenChange={onOpenChange}
      title={income ? "Nova receita do extrato" : "Nova despesa do extrato"}
      description={line ? `${formatDate(line.postedAt)} · ${formatCents(Math.abs(line.amountCents))} · já entra como pago` : undefined}
      schema={schema}
      defaultValues={{ description: line?.memo ?? "", categoryId: "", costCenterId: "", contactId: "", notes: "" }}
      onSubmit={onSubmit}
      submitLabel="Criar e conciliar"
    >
      {(form) => (
        <div className="space-y-4">
          <FormRow control={form.control} name="description" label="Descrição">
            {(f) => <Input {...f} maxLength={255} />}
          </FormRow>
          <FormRow control={form.control} name="categoryId" label="Categoria">
            {(f) => <CategorySelect kind={income ? "INCOME" : "EXPENSE"} value={f.value} onChange={f.onChange} />}
          </FormRow>
          <FormRow control={form.control} name="costCenterId" label="Centro de custo (opcional)">
            {(f) => (
              <Select value={f.value || NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)}>
                <SelectTrigger aria-label="Centro de custo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Nenhum</SelectItem>
                  {(lookups?.costCenters ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormRow>
          <FormRow control={form.control} name="contactId" label={income ? "Pagador (opcional)" : "Fornecedor (opcional)"}>
            {(f) => <ContactSelect value={f.value} onChange={f.onChange} />}
          </FormRow>
          <FormRow control={form.control} name="notes" label="Observações (opcional)">
            {(f) => <Input {...f} maxLength={2000} />}
          </FormRow>
        </div>
      )}
    </SideSheetForm>
  );
}
