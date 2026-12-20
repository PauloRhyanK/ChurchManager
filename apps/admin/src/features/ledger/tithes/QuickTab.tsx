import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, DateField, IconButton, MoneyInput, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { MemberSelect } from "@/features/members/shared";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, toDateInputValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AccountSelect, CategorySelect, LEDGER_KEY, PAYMENT_METHOD_LABELS, useInvalidateLedger, useLedgerLookups, type LedgerPaymentMethod } from "../shared";
import { NativeSelect } from "./NativeSelect";
import { tithesApi, type QuickTithe } from "./tithes-api";

/** Lançamento rápido: vários seguidos, cada um vira um lançamento pago no livro-caixa. */
export function QuickTab() {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const invalidate = useInvalidateLedger();
  const qc = useQueryClient();
  const { data: lookups } = useLedgerLookups();
  const meta = useQuery({ queryKey: [...LEDGER_KEY, "tithes", "meta"], queryFn: tithesApi.meta });

  const [date, setDate] = useState(toDateInputValue(new Date()));
  const [memberId, setMemberId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState<LedgerPaymentMethod>("PIX");
  const [accountId, setAccountId] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [undoing, setUndoing] = useState<QuickTithe | null>(null);

  useEffect(() => {
    if (!categoryId && meta.data?.titheCategoryId) setCategoryId(meta.data.titheCategoryId);
  }, [meta.data, categoryId]);
  useEffect(() => {
    if (!accountId && lookups?.accounts.length) setAccountId((lookups.accounts.find((a) => a.isDefault) ?? lookups.accounts[0]).id);
  }, [lookups, accountId]);

  const day = useQuery({ queryKey: [...LEDGER_KEY, "tithes", "day", date], queryFn: () => tithesApi.day(date) });

  async function save() {
    if (!categoryId) return toast.error("Escolha o tipo (dízimo, oferta ou outra receita).");
    if (!amount || amount <= 0) return toast.error("Informe o valor.");
    if (!accountId) return toast.error("Escolha a conta.");
    setSaving(true);
    try {
      await tithesApi.createQuick({
        memberId: memberId ?? undefined,
        categoryId,
        amountCents: amount,
        paymentMethod: method,
        date,
        accountId,
        notes: notes.trim() || undefined,
      });
      toast.success("Lançado.");
      setMemberId(null);
      setAmount(null);
      setNotes("");
      qc.invalidateQueries({ queryKey: [...LEDGER_KEY, "tithes", "day"] });
      invalidate();
    } catch (err) {
      toast.error("Não foi possível lançar", { description: getApiErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  const tithe = meta.data?.titheCategoryId;
  const offering = meta.data?.offeringCategoryId;
  const items = day.data?.items ?? [];

  return (
    <div className="space-y-4">
      {canEdit && (
        <form
          className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-medium text-muted-foreground">Membro (vazio = oferta anônima)</label>
            <MemberSelect value={memberId} onChange={(id) => setMemberId(id)} placeholder="Buscar membro" />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-medium text-muted-foreground">Tipo</label>
            <div className="flex gap-2">
              {tithe && <Button type="button" variant={categoryId === tithe ? "default" : "outline"} onClick={() => setCategoryId(tithe)}>Dízimo</Button>}
              {offering && <Button type="button" variant={categoryId === offering ? "default" : "outline"} onClick={() => setCategoryId(offering)}>Oferta</Button>}
              <CategorySelect kind="INCOME" value={categoryId} onChange={setCategoryId} placeholder="Outra receita" className="min-w-0 flex-1" />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Valor</label>
            <MoneyInput value={amount} onChange={setAmount} aria-label="Valor" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Forma de pagamento</label>
            <NativeSelect
              value={method}
              onChange={(v) => setMethod(v as LedgerPaymentMethod)}
              options={(Object.keys(PAYMENT_METHOD_LABELS) as LedgerPaymentMethod[]).map((k) => ({ value: k, label: PAYMENT_METHOD_LABELS[k] }))}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Data</label>
            <DateField value={date} onChange={setDate} aria-label="Data" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Conta</label>
            <AccountSelect value={accountId} onChange={setAccountId} />
          </div>
          <div className="space-y-1 sm:col-span-2 lg:col-span-3">
            <label className="text-xs font-medium text-muted-foreground">Observação (opcional)</label>
            <Input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full gap-2" disabled={saving}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Lançar
            </Button>
          </div>
        </form>
      )}

      <div className="rounded-lg border">
        <div className="flex items-center justify-between border-b p-3">
          <div className="font-medium">Lançamentos de {date.split("-").reverse().join("/")}</div>
          <div className="text-sm"><span className="text-muted-foreground">{day.data?.count ?? 0} · </span><strong className="tabular-nums">{formatCents(day.data?.totalCents ?? 0)}</strong></div>
        </div>
        {items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Nada lançado neste dia.</p>
        ) : (
          <ul className="divide-y">
            {items.map((i) => (
              <li key={i.id} className="flex items-center gap-2 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className={cn("truncate font-medium", i.status === "CANCELED" && "text-muted-foreground line-through")}>{i.description}</div>
                  <div className="text-xs text-muted-foreground">
                    {i.paymentMethod ? PAYMENT_METHOD_LABELS[i.paymentMethod] : "—"} · {i.accountName}
                  </div>
                </div>
                {i.status === "CANCELED" && <StatusBadge label="Desfeito" tone="neutral" />}
                <span className={cn("tabular-nums", i.status === "CANCELED" && "text-muted-foreground line-through")}>{formatCents(i.amountCents)}</span>
                {canEdit && i.status !== "CANCELED" && <IconButton icon={Undo2} label="Desfazer" onClick={() => setUndoing(i)} />}
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={!!undoing}
        onOpenChange={(o) => !o && setUndoing(null)}
        title="Desfazer este lançamento?"
        description={undoing ? `${undoing.description} — ${formatCents(undoing.amountCents)}. O lançamento fica cancelado no livro-caixa.` : undefined}
        confirmLabel="Desfazer"
        destructive
        onConfirm={async () => {
          if (!undoing) return;
          await tithesApi.undoQuick(undoing.id);
          qc.invalidateQueries({ queryKey: [...LEDGER_KEY, "tithes", "day"] });
          invalidate();
          toast.success("Lançamento desfeito.");
        }}
      />
    </div>
  );
}
