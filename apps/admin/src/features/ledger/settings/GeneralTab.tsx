import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormRow, MoneyInput } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { getApiErrorMessage } from "@/lib/api";
import { AccountSelect, CategorySelect, LEDGER_KEY, ledgerApi, useInvalidateLedger, type LedgerSettings } from "../shared";

const percentOk = (v: string) => {
  if (v === "") return true;
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 100;
};

const generalSchema = z.object({
  approvalThresholdCents: z.number().nullable(),
  gatewayAccountId: z.string(),
  cotasCategoryId: z.string(),
  eventsCategoryId: z.string(),
  titheCategoryId: z.string(),
  offeringCategoryId: z.string(),
  remittancePercent: z.string().refine(percentOk, "Use um valor de 0 a 100."),
});
type GeneralValues = z.infer<typeof generalSchema>;

function toValues(s: LedgerSettings): GeneralValues {
  return {
    approvalThresholdCents: s.approvalThresholdCents,
    gatewayAccountId: s.gatewayAccountId ?? "",
    cotasCategoryId: s.cotasCategoryId ?? "",
    eventsCategoryId: s.eventsCategoryId ?? "",
    titheCategoryId: s.titheCategoryId ?? "",
    offeringCategoryId: s.offeringCategoryId ?? "",
    remittancePercent: s.remittancePercentBps == null ? "" : String(s.remittancePercentBps / 100).replace(".", ","),
  };
}

function GeneralForm({ initial }: { initial: GeneralValues }) {
  const invalidate = useInvalidateLedger();
  const [saving, setSaving] = useState(false);
  const form = useForm<GeneralValues>({ resolver: zodResolver(generalSchema), defaultValues: initial });

  async function save(v: GeneralValues) {
    setSaving(true);
    try {
      await ledgerApi.putSettings({
        approvalThresholdCents: v.approvalThresholdCents,
        gatewayAccountId: v.gatewayAccountId || null,
        cotasCategoryId: v.cotasCategoryId || null,
        eventsCategoryId: v.eventsCategoryId || null,
        titheCategoryId: v.titheCategoryId || null,
        offeringCategoryId: v.offeringCategoryId || null,
        remittancePercentBps: v.remittancePercent === "" ? null : Math.round(Number(v.remittancePercent.replace(",", ".")) * 100),
      });
      await invalidate();
      form.reset(v);
      toast.success("Configurações salvas.");
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={(e) => void form.handleSubmit(save)(e)} className="max-w-2xl space-y-5" noValidate>
        <FormRow
          control={form.control}
          name="approvalThresholdCents"
          label="Limite para aprovação de despesa"
          description="Despesas a partir deste valor nascem aguardando aprovação. Vazio = sem aprovação."
        >
          {(f) => <MoneyInput {...f} value={f.value as number | null} />}
        </FormRow>
        <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Categorias padrão</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow control={form.control} name="titheCategoryId" label="Dízimos">
            {(f) => <CategorySelect kind="INCOME" value={f.value} onChange={f.onChange} allLabel="Nenhuma" />}
          </FormRow>
          <FormRow control={form.control} name="offeringCategoryId" label="Ofertas">
            {(f) => <CategorySelect kind="INCOME" value={f.value} onChange={f.onChange} allLabel="Nenhuma" />}
          </FormRow>
          <FormRow control={form.control} name="cotasCategoryId" label="Cotas e campanhas (Asaas)">
            {(f) => <CategorySelect kind="INCOME" value={f.value} onChange={f.onChange} allLabel="Nenhuma" />}
          </FormRow>
          <FormRow control={form.control} name="eventsCategoryId" label="Eventos">
            {(f) => <CategorySelect kind="INCOME" value={f.value} onChange={f.onChange} allLabel="Nenhuma" />}
          </FormRow>
        </div>
        <FormRow control={form.control} name="gatewayAccountId" label="Conta que recebe os pagamentos do Asaas">
          {(f) => <AccountSelect value={f.value} onChange={f.onChange} allLabel="Nenhuma" />}
        </FormRow>
        <FormRow control={form.control} name="remittancePercent" label="Repasse da filial para a sede (%)" description="Usado na prestação de contas das filiais.">
          {(f) => <Input {...f} inputMode="decimal" className="w-32" placeholder="10" />}
        </FormRow>
        <Button type="submit" disabled={saving}>
          {saving ? "Salvando…" : "Salvar configurações"}
        </Button>
      </form>
    </Form>
  );
}

/** Regras gerais do livro-caixa: aprovação e categorias padrão. */
export function GeneralTab() {
  const { data, isLoading } = useQuery({ queryKey: [...LEDGER_KEY, "settings"], queryFn: ledgerApi.settings });
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  return <GeneralForm initial={toValues(data)} />;
}
