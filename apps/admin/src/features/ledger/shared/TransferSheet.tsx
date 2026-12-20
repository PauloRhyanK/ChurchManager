import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, MoneyInput, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { toDateInputValue } from "@/lib/format";
import { ledgerApi } from "./api";
import { AccountSelect } from "./AccountSelect";
import { useInvalidateLedger } from "./hooks";

const schema = z
  .object({
    fromAccountId: z.string().min(1, "Escolha a conta de origem."),
    toAccountId: z.string().min(1, "Escolha a conta de destino."),
    amountCents: z.number({ required_error: "Informe o valor.", invalid_type_error: "Informe o valor." }).int().min(1, "Informe o valor."),
    date: z.string().min(1, "Informe a data."),
    description: z.string().max(255, "Máximo de 255 caracteres."),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, { path: ["toAccountId"], message: "Escolha uma conta diferente da origem." });
type Values = z.infer<typeof schema>;

export interface TransferSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Conta de origem já escolhida (ex.: a aberta no extrato). */
  fromAccountId?: string;
  onDone?: () => void;
}

/** Transferência entre duas contas ou caixas. */
export function TransferSheet({ open, onOpenChange, fromAccountId, onDone }: TransferSheetProps) {
  const invalidate = useInvalidateLedger();
  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={onOpenChange}
      title="Transferência"
      description="Move dinheiro de uma conta para outra. Não é receita nem despesa."
      schema={schema}
      defaultValues={{ fromAccountId: fromAccountId ?? "", toAccountId: "", amountCents: null as unknown as number, date: toDateInputValue(new Date()), description: "" }}
      onSubmit={async (v) => {
        await ledgerApi.transfer({
          fromAccountId: v.fromAccountId,
          toAccountId: v.toAccountId,
          amountCents: v.amountCents,
          date: v.date,
          ...(v.description.trim() ? { description: v.description.trim() } : {}),
        });
        void invalidate();
      }}
      onSuccess={() => {
        toast.success("Transferência registrada.");
        onDone?.();
      }}
      submitLabel="Transferir"
      width="sm"
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="fromAccountId" label="De">
            {(f) => <AccountSelect value={f.value} onChange={f.onChange} />}
          </FormRow>
          <FormRow control={form.control} name="toAccountId" label="Para">
            {(f) => <AccountSelect value={f.value} onChange={f.onChange} excludeId={form.watch("fromAccountId")} />}
          </FormRow>
          <FormRow control={form.control} name="amountCents" label="Valor">
            {(f) => <MoneyInput {...f} value={f.value as number | null} />}
          </FormRow>
          <FormRow control={form.control} name="date" label="Data">
            {(f) => <DateField {...f} className="sm:w-full" />}
          </FormRow>
          <FormRow control={form.control} name="description" label="Descrição (opcional)">
            {(f) => <Input {...f} maxLength={255} placeholder="Ex.: Depósito do culto" />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}
