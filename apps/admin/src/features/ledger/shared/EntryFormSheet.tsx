import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText, Loader2, Paperclip, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, IconButton, MoneyInput, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, toDateInputValue } from "@/lib/format";
import { ledgerApi } from "./api";
import { AccountSelect } from "./AccountSelect";
import { CategorySelect } from "./CategorySelect";
import { ContactSelect } from "./ContactSelect";
import { CostCenterSplitEditor } from "./CostCenterSplitEditor";
import { splitSum } from "./split-utils";
import { useInvalidateLedger } from "./hooks";
import { FREQUENCY_LABELS, PAYMENT_METHOD_LABELS } from "./labels";
import { MemberSelect } from "./MemberSelect";
import type { LedgerEntry, LedgerPaymentMethod, SplitRow } from "./types";

const NO_METHOD = "__none__";

const money = (msg: string) => z.number({ required_error: msg, invalid_type_error: msg }).int().min(1, msg);

const schema = z
  .object({
    description: z.string().trim().min(1, "Informe a descrição.").max(255, "Máximo de 255 caracteres."),
    amountCents: money("Informe o valor."),
    competenceDate: z.string().min(1, "Informe a data."),
    dueDate: z.string(),
    accountId: z.string().min(1, "Escolha a conta."),
    categoryId: z.string().min(1, "Escolha a categoria."),
    paymentMethod: z.string(),
    contactId: z.string(),
    memberId: z.string(),
    documentNumber: z.string().max(64, "Máximo de 64 caracteres."),
    notes: z.string().max(5000, "Máximo de 5000 caracteres."),
    splits: z.array(z.object({ costCenterId: z.string().min(1, "Escolha o centro de custo."), amountCents: z.number().nullable() })),
    mode: z.enum(["single", "installments", "recurrence"]),
    installmentCount: z.number().int().min(2, "Mínimo de 2 parcelas.").max(60, "Máximo de 60 parcelas."),
    intervalMonths: z.number().int().min(1).max(12),
    frequency: z.string(),
    recurrenceEnd: z.string(),
    paidNow: z.boolean(),
    paidAt: z.string(),
    interestCents: z.number().nullable(),
    fineCents: z.number().nullable(),
    discountCents: z.number().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.splits.length && splitSum(v.splits as SplitRow[]) !== v.amountCents) {
      ctx.addIssue({ code: "custom", path: ["splits"], message: "A soma do rateio deve ser igual ao valor." });
    }
    if (v.paidNow && !v.paidAt) ctx.addIssue({ code: "custom", path: ["paidAt"], message: "Informe a data do pagamento." });
    if (v.mode === "installments" && !(v.dueDate || v.competenceDate)) {
      ctx.addIssue({ code: "custom", path: ["dueDate"], message: "Informe o vencimento da primeira parcela." });
    }
    if (v.recurrenceEnd && v.mode === "recurrence" && v.recurrenceEnd < (v.dueDate || v.competenceDate)) {
      ctx.addIssue({ code: "custom", path: ["recurrenceEnd"], message: "A data final é anterior ao início." });
    }
  });

type FormValues = z.infer<typeof schema>;

export interface EntryFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tipo do lançamento novo. Ignorado na edição (vale o do lançamento). */
  kind: "INCOME" | "EXPENSE";
  /** Lançamento existente: abre em modo de edição. */
  entry?: LedgerEntry | null;
  /** Valores iniciais de um lançamento novo (ex.: conta, categoria, vencimento). */
  defaults?: Partial<Pick<FormValues, "description" | "amountCents" | "accountId" | "categoryId" | "competenceDate" | "dueDate" | "contactId" | "memberId">>;
  /** Chamado depois de gravar (a lista já foi invalidada). */
  onSaved?: (entry: LedgerEntry) => void;
}

function initial(entry?: LedgerEntry | null, defaults?: EntryFormSheetProps["defaults"]): FormValues {
  const today = toDateInputValue(new Date());
  return {
    description: entry?.description ?? defaults?.description ?? "",
    amountCents: (entry?.amountCents ?? defaults?.amountCents ?? null) as number,
    competenceDate: entry?.competenceDate ?? defaults?.competenceDate ?? today,
    dueDate: entry?.dueDate ?? defaults?.dueDate ?? "",
    accountId: entry?.accountId ?? defaults?.accountId ?? "",
    categoryId: entry?.categoryId ?? defaults?.categoryId ?? "",
    paymentMethod: entry?.paymentMethod ?? NO_METHOD,
    contactId: entry?.contactId ?? defaults?.contactId ?? "",
    memberId: entry?.memberId ?? defaults?.memberId ?? "",
    documentNumber: entry?.documentNumber ?? "",
    notes: entry?.notes ?? "",
    splits: entry?.splits.map((s) => ({ costCenterId: s.costCenterId, amountCents: s.amountCents })) ?? [],
    mode: "single",
    installmentCount: 2,
    intervalMonths: 1,
    frequency: "MONTHLY",
    recurrenceEnd: "",
    paidNow: false,
    paidAt: today,
    interestCents: null,
    fineCents: null,
    discountCents: null,
  };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** Anexos de um lançamento existente (lista, abrir, remover, enviar). */
function ExistingAttachments({ entryId }: { entryId: string }) {
  const invalidate = useInvalidateLedger();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { data, refetch } = useQuery({ queryKey: ["ledger", "entry", entryId], queryFn: () => ledgerApi.entry(entryId) });

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(files)) await ledgerApi.uploadAttachment(entryId, f);
      toast.success("Comprovante anexado.");
      await refetch();
      void invalidate();
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove(id: string) {
    try {
      await ledgerApi.removeAttachment(entryId, id);
      await refetch();
      void invalidate();
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-2">
      {data?.attachments.map((a) => (
        <div key={a.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{a.fileName}</span>
          {a.url && (
            <IconButton icon={ExternalLink} label="Abrir" onClick={() => window.open(a.url as string, "_blank", "noopener,noreferrer")} />
          )}
          <IconButton icon={Trash2} label="Remover anexo" onClick={() => void remove(a.id)} />
        </div>
      ))}
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden onChange={(e) => void upload(e.target.files)} />
      <Button type="button" variant="outline" size="sm" className="gap-2" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Paperclip className="h-4 w-4" aria-hidden="true" />}
        Anexar comprovante
      </Button>
      <p className="text-xs text-muted-foreground">Imagem até 5 MB ou PDF até 10 MB.</p>
    </div>
  );
}

/**
 * Painel de lançamento de receita ou despesa (novo ou edição): básico, classificação com rateio,
 * pagamento (em aberto, já pago, parcelado ou recorrente) e anexos.
 */
export function EntryFormSheet({ open, onOpenChange, kind, entry, defaults, onSaved }: EntryFormSheetProps) {
  const invalidate = useInvalidateLedger();
  const [pending, setPending] = useState<File[]>([]);
  const pendingInput = useRef<HTMLInputElement>(null);
  const editing = !!entry;
  const effKind = entry && entry.kind !== "TRANSFER" ? entry.kind : kind;
  const income = effKind === "INCOME";
  const automatic = !!entry && entry.source !== "MANUAL" && entry.source !== "RECURRENCE";
  const lockMoney = !!entry && (entry.status === "PAID" || automatic);
  const lockText = automatic;

  const title = editing ? "Editar lançamento" : income ? "Nova entrada" : "Nova saída";

  async function onSubmit(v: FormValues) {
    const method = v.paymentMethod === NO_METHOD ? null : (v.paymentMethod as LedgerPaymentMethod);
    const splits = (v.splits as SplitRow[]).map((s) => ({ costCenterId: s.costCenterId, amountCents: s.amountCents as number }));
    if (entry) {
      const body: Record<string, unknown> = {
        competenceDate: v.competenceDate,
        dueDate: v.dueDate || null,
        categoryId: v.categoryId,
        paymentMethod: method,
        contactId: v.contactId || null,
        memberId: v.memberId || null,
        documentNumber: v.documentNumber || null,
        notes: v.notes || null,
        splits,
      };
      if (!lockText) body.description = v.description;
      if (!lockMoney) {
        body.amountCents = v.amountCents;
        body.accountId = v.accountId;
      }
      const saved = await ledgerApi.updateEntry(entry.id, body);
      void invalidate();
      return saved;
    }
    const body: Record<string, unknown> = {
      kind: effKind,
      description: v.description,
      amountCents: v.amountCents,
      competenceDate: v.competenceDate,
      accountId: v.accountId,
      categoryId: v.categoryId,
    };
    if (v.dueDate) body.dueDate = v.dueDate;
    if (method) body.paymentMethod = method;
    if (v.contactId) body.contactId = v.contactId;
    if (v.memberId) body.memberId = v.memberId;
    if (v.documentNumber) body.documentNumber = v.documentNumber;
    if (v.notes) body.notes = v.notes;
    if (splits.length) body.splits = splits;
    if (v.mode === "installments") body.installments = { count: v.installmentCount, intervalMonths: v.intervalMonths };
    if (v.mode === "recurrence") body.recurrence = { frequency: v.frequency, ...(v.recurrenceEnd ? { endDate: v.recurrenceEnd } : {}) };
    if (v.mode === "single" && v.paidNow) {
      body.paid = {
        paidAt: v.paidAt,
        ...(method ? { paymentMethod: method } : {}),
        ...(v.interestCents ? { interestCents: v.interestCents } : {}),
        ...(v.fineCents ? { fineCents: v.fineCents } : {}),
        ...(v.discountCents ? { discountCents: v.discountCents } : {}),
      };
    }
    const res = await ledgerApi.createEntry(body);
    for (const f of pending) {
      try {
        await ledgerApi.uploadAttachment(res.entry.id, f);
      } catch (err) {
        toast.error(`Lançamento salvo, mas o anexo "${f.name}" falhou: ${getApiErrorMessage(err)}`);
      }
    }
    void invalidate();
    return res.entry;
  }

  return (
    <SideSheetForm<FormValues, FormValues>
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setPending([]);
      }}
      title={title}
      description={automatic ? "Lançamento automático: só categoria, rateio e observações podem mudar." : undefined}
      schema={schema}
      defaultValues={initial(entry, defaults)}
      onSubmit={onSubmit}
      onSuccess={(saved) => {
        toast.success(editing ? "Lançamento atualizado." : "Lançamento salvo.");
        onSaved?.(saved as LedgerEntry);
      }}
      width="lg"
    >
      {(form) => {
        const v = form.watch();
        return (
          <>
            <Section title="Básico">
              <FormRow control={form.control} name="description" label="Descrição">
                {(f) => <Input {...f} maxLength={255} disabled={lockText} placeholder={income ? "Ex.: Oferta de missões" : "Ex.: Conta de energia"} />}
              </FormRow>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormRow control={form.control} name="amountCents" label="Valor" description={lockMoney ? "Desfaça o pagamento para mudar o valor." : undefined}>
                  {(f) => <MoneyInput {...f} value={f.value as number | null} disabled={lockMoney} />}
                </FormRow>
                <FormRow control={form.control} name="accountId" label={income ? "Conta que recebe" : "Conta que paga"}>
                  {(f) => <AccountSelect value={f.value} onChange={f.onChange} disabled={lockMoney} />}
                </FormRow>
                <FormRow control={form.control} name="competenceDate" label="Competência" description="Mês a que o lançamento pertence.">
                  {(f) => <DateField {...f} className="sm:w-full" />}
                </FormRow>
                <FormRow control={form.control} name="dueDate" label={v.mode === "installments" ? "1º vencimento" : "Vencimento"}>
                  {(f) => <DateField {...f} className="sm:w-full" />}
                </FormRow>
              </div>
            </Section>

            <Section title="Classificação">
              <FormRow control={form.control} name="categoryId" label="Categoria">
                {(f) => <CategorySelect kind={effKind} value={f.value} onChange={f.onChange} />}
              </FormRow>
              <FormRow control={form.control} name="splits" label="Centros de custo">
                {(f) => <CostCenterSplitEditor value={f.value as SplitRow[]} onChange={f.onChange} totalCents={v.amountCents ?? null} />}
              </FormRow>
              <FormRow control={form.control} name="contactId" label={income ? "Pagador (opcional)" : "Fornecedor ou favorecido (opcional)"}>
                {(f) => <ContactSelect value={f.value} onChange={f.onChange} selectedLabel={entry?.contactName} />}
              </FormRow>
              {income && (
                <FormRow control={form.control} name="memberId" label="Membro (dizimista ou ofertante)">
                  {(f) => <MemberSelect value={f.value} onChange={f.onChange} />}
                </FormRow>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <FormRow control={form.control} name="paymentMethod" label="Forma de pagamento">
                  {(f) => (
                    <Select value={f.value} onValueChange={f.onChange}>
                      <SelectTrigger aria-label="Forma de pagamento">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_METHOD}>Não informada</SelectItem>
                        {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                          <SelectItem key={k} value={k}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormRow>
                <FormRow control={form.control} name="documentNumber" label="Nº do documento">
                  {(f) => <Input {...f} maxLength={64} placeholder="Nota, boleto…" />}
                </FormRow>
              </div>
            </Section>

            {!editing && (
              <Section title="Pagamento">
                <FormRow control={form.control} name="mode" label="Como lançar">
                  {(f) => (
                    <Select value={f.value} onValueChange={f.onChange}>
                      <SelectTrigger aria-label="Como lançar">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="single">Uma vez</SelectItem>
                        <SelectItem value="installments">Parcelado</SelectItem>
                        <SelectItem value="recurrence">Repetir (recorrente)</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </FormRow>
                {v.mode === "installments" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormRow control={form.control} name="installmentCount" label="Parcelas">
                      {(f) => <Input type="number" min={2} max={60} value={f.value} onChange={(e) => f.onChange(Number(e.target.value))} />}
                    </FormRow>
                    <FormRow control={form.control} name="intervalMonths" label="Intervalo (meses)">
                      {(f) => <Input type="number" min={1} max={12} value={f.value} onChange={(e) => f.onChange(Number(e.target.value))} />}
                    </FormRow>
                    <p className="text-xs text-muted-foreground sm:col-span-2">
                      O valor informado é o total. Ele é dividido nas parcelas e a sobra de centavos vai para a última
                      {v.amountCents ? ` (≈ ${formatCents(Math.floor(v.amountCents / Math.max(2, v.installmentCount || 2)))} cada)` : ""}.
                    </p>
                  </div>
                )}
                {v.mode === "recurrence" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormRow control={form.control} name="frequency" label="Frequência">
                      {(f) => (
                        <Select value={f.value} onValueChange={f.onChange}>
                          <SelectTrigger aria-label="Frequência">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(FREQUENCY_LABELS).map(([k, label]) => (
                              <SelectItem key={k} value={k}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </FormRow>
                    <FormRow control={form.control} name="recurrenceEnd" label="Até (opcional)" description="Sem data, gera 12 meses à frente e completa ao abrir a lista.">
                      {(f) => <DateField {...f} className="sm:w-full" />}
                    </FormRow>
                  </div>
                )}
                {v.mode === "single" && (
                  <>
                    <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                      <label htmlFor="paid-now" className="text-sm font-medium">
                        {income ? "Já recebido" : "Já pago"}
                      </label>
                      <Switch id="paid-now" checked={v.paidNow} onCheckedChange={(c) => form.setValue("paidNow", c, { shouldDirty: true })} />
                    </div>
                    {v.paidNow && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormRow control={form.control} name="paidAt" label={income ? "Recebido em" : "Pago em"}>
                          {(f) => <DateField {...f} className="sm:w-full" />}
                        </FormRow>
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
              </Section>
            )}

            <Section title="Anexos e observações">
              <FormRow control={form.control} name="notes" label="Observações">
                {(f) => <Textarea {...f} rows={3} maxLength={5000} />}
              </FormRow>
              {entry ? (
                <ExistingAttachments entryId={entry.id} />
              ) : (
                <div className="space-y-2">
                  {pending.map((f, i) => (
                    <div key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
                      <IconButton icon={Trash2} label="Tirar anexo" onClick={() => setPending((p) => p.filter((_, idx) => idx !== i))} />
                    </div>
                  ))}
                  <input
                    ref={pendingInput}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    multiple
                    hidden
                    onChange={(e) => {
                      setPending((p) => [...p, ...Array.from(e.target.files ?? [])]);
                      e.target.value = "";
                    }}
                  />
                  <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => pendingInput.current?.click()}>
                    <Paperclip className="h-4 w-4" aria-hidden="true" /> Anexar comprovante
                  </Button>
                  <p className="text-xs text-muted-foreground">Enviado ao salvar. Imagem até 5 MB ou PDF até 10 MB.</p>
                </div>
              )}
            </Section>
          </>
        );
      }}
    </SideSheetForm>
  );
}
