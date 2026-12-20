import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, MoneyInput, SideSheetForm } from "@/components/kit";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCents, toDateInputValue } from "@/lib/format";
import { ledgerApi } from "./api";
import { AccountSelect } from "./AccountSelect";
import { useInvalidateLedger } from "./hooks";
import { PAYMENT_METHOD_LABELS } from "./labels";
import type { LedgerEntry, LedgerPaymentMethod } from "./types";

const KEEP = "__keep__";

const schema = z.object({
  paidAt: z.string().min(1, "Informe a data."),
  accountId: z.string(),
  paymentMethod: z.string(),
  interestCents: z.number().nullable(),
  fineCents: z.number().nullable(),
  discountCents: z.number().nullable(),
});
type Values = z.infer<typeof schema>;

export interface PayEntrySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Um lançamento (com juros, multa e desconto) ou vários (pagar em lote). */
  entries: LedgerEntry[];
  onDone?: () => void;
}

/** Pagar ou receber um ou mais lançamentos em aberto. */
export function PayEntrySheet({ open, onOpenChange, entries, onDone }: PayEntrySheetProps) {
  const invalidate = useInvalidateLedger();
  const single = entries.length === 1 ? entries[0] : null;
  const income = entries.every((e) => e.kind === "INCOME");
  const verb = income ? "Receber" : "Pagar";

  async function onSubmit(v: Values) {
    const method = v.paymentMethod === KEEP ? undefined : (v.paymentMethod as LedgerPaymentMethod);
    if (single) {
      await ledgerApi.payEntry(single.id, {
        paidAt: v.paidAt,
        ...(v.accountId ? { accountId: v.accountId } : {}),
        ...(method ? { paymentMethod: method } : {}),
        ...(v.interestCents ? { interestCents: v.interestCents } : {}),
        ...(v.fineCents ? { fineCents: v.fineCents } : {}),
        ...(v.discountCents ? { discountCents: v.discountCents } : {}),
      });
      toast.success(income ? "Recebimento registrado." : "Pagamento registrado.");
    } else {
      const res = await ledgerApi.bulkPay({
        ids: entries.map((e) => e.id),
        paidAt: v.paidAt,
        ...(v.accountId ? { accountId: v.accountId } : {}),
        ...(method ? { paymentMethod: method } : {}),
      });
      if (res.failed.length) toast.warning(`${res.paid} pagos. ${res.failed.length} não foram: ${res.failed[0].message}`);
      else toast.success(`${res.paid} lançamentos pagos.`);
    }
    void invalidate();
  }

  const total = entries.reduce((s, e) => s + e.amountCents, 0);

  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={onOpenChange}
      title={single ? `${verb}: ${single.description}` : `${verb} ${entries.length} lançamentos`}
      description={`Valor nominal ${formatCents(total)}.`}
      schema={schema}
      defaultValues={{
        paidAt: toDateInputValue(new Date()),
        accountId: "",
        paymentMethod: single?.paymentMethod ?? KEEP,
        interestCents: null,
        fineCents: null,
        discountCents: null,
      }}
      onSubmit={onSubmit}
      onSuccess={() => onDone?.()}
      submitLabel={verb}
      width="sm"
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="paidAt" label={income ? "Recebido em" : "Pago em"}>
            {(f) => <DateField {...f} className="sm:w-full" />}
          </FormRow>
          <FormRow control={form.control} name="accountId" label="Conta" description={single ? `Vazio mantém ${single.accountName}.` : "Vazio mantém a conta de cada lançamento."}>
            {(f) => <AccountSelect value={f.value} onChange={f.onChange} allLabel="Manter a conta do lançamento" />}
          </FormRow>
          <FormRow control={form.control} name="paymentMethod" label="Forma de pagamento">
            {(f) => (
              <Select value={f.value} onValueChange={f.onChange}>
                <SelectTrigger aria-label="Forma de pagamento">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP}>Manter / não informar</SelectItem>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormRow>
          {single && (
            <div className="grid gap-3 sm:grid-cols-3">
              <FormRow control={form.control} name="interestCents" label="Juros">
                {(f) => <MoneyInput {...f} value={f.value as number | null} />}
              </FormRow>
              <FormRow control={form.control} name="fineCents" label="Multa">
                {(f) => <MoneyInput {...f} value={f.value as number | null} />}
              </FormRow>
              <FormRow control={form.control} name="discountCents" label="Desconto">
                {(f) => <MoneyInput {...f} value={f.value as number | null} />}
              </FormRow>
            </div>
          )}
        </>
      )}
    </SideSheetForm>
  );
}
