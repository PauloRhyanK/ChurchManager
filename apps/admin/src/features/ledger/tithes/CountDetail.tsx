import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CheckCheck, Plus, Printer, Save, Send, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { IconButton, MoneyInput, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { MemberSelect } from "@/features/members/shared";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { CategorySelect, LEDGER_KEY, PAYMENT_METHOD_LABELS, useLedgerLookups, type LedgerPaymentMethod } from "../shared";
import { COUNT_STATUS } from "./count-status";
import { CountTermPage } from "./CountTermPage";
import { NativeSelect } from "./NativeSelect";
import { PrintOverlay } from "./PrintOverlay";
import { tithesApi, type CashCount } from "./tithes-api";

interface DraftLine {
  key: string;
  categoryId: string;
  categoryName: string;
  paymentMethod: LedgerPaymentMethod;
  amountCents: number;
  memberId: string | null;
  memberName: string | null;
  envelopeNumber: string;
  costCenterId: string;
  note: string;
}

let seq = 0;
const METHODS = (Object.keys(PAYMENT_METHOD_LABELS) as LedgerPaymentMethod[]).map((k) => ({ value: k, label: PAYMENT_METHOD_LABELS[k] }));

export function CountDetail({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const canAdmin = can("FINANCIAL_ADMIN", "EDIT");
  const qc = useQueryClient();
  const { data: lookups } = useLedgerLookups();
  const q = useQuery({ queryKey: [...LEDGER_KEY, "tithes", "count", id], queryFn: () => tithesApi.count(id as string), enabled: !!id });
  const c = q.data;

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [form, setForm] = useState({ categoryId: "", method: "CASH" as LedgerPaymentMethod, amount: null as number | null, memberId: null as string | null, envelope: "", costCenterId: "", note: "" });
  const [conferred, setConferred] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [canceling, setCanceling] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!c) return;
    setLines(c.lines.map((l) => ({ key: l.id, categoryId: l.categoryId, categoryName: l.categoryName, paymentMethod: l.paymentMethod, amountCents: l.amountCents, memberId: l.memberId, memberName: l.memberName, envelopeNumber: l.envelopeNumber ?? "", costCenterId: l.costCenterId ?? "", note: l.note ?? "" })));
    setConferred(c.countedTotalCents);
    setReason("");
    setCanceling(false);
  }, [c]);

  const editable = !!c && canEdit && (c.status === "DRAFT" || c.status === "COUNTED");
  const total = lines.reduce((s, l) => s + l.amountCents, 0);

  function categoryName(cid: string) {
    const walk = (nodes: { id: string; name: string; children: unknown[] }[]): string | null => {
      for (const n of nodes) {
        if (n.id === cid) return n.name;
        const r = walk(n.children as never);
        if (r) return r;
      }
      return null;
    };
    return walk((lookups?.categories ?? []) as never) ?? "Categoria";
  }

  function addLine() {
    if (!form.categoryId) return toast.error("Escolha a categoria.");
    if (!form.amount) return toast.error("Informe o valor.");
    seq += 1;
    setLines((ls) => [...ls, { key: `n${seq}`, categoryId: form.categoryId, categoryName: categoryName(form.categoryId), paymentMethod: form.method, amountCents: form.amount as number, memberId: form.memberId, memberName: null, envelopeNumber: form.envelope.trim(), costCenterId: form.costCenterId, note: form.note.trim() }]);
    setForm((f) => ({ ...f, amount: null, memberId: null, envelope: "", note: "" }));
  }

  async function run<T>(fn: () => Promise<CashCount>, ok: string) {
    setBusy(true);
    try {
      const r = await fn();
      qc.setQueryData([...LEDGER_KEY, "tithes", "count", id], r);
      onChanged();
      toast.success(ok);
    } catch (err) {
      toast.error("Não foi possível concluir", { description: getApiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
    return null as T | null;
  }

  const diff = c && conferred != null ? conferred - c.countedTotalCents : 0;

  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader><SheetTitle>{c?.title ?? "Contagem"}</SheetTitle></SheetHeader>
        {!c ? (
          <p className="mt-4 text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="mt-3 space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge {...statusProps(COUNT_STATUS, c.status)} />
              <span className="text-muted-foreground">{formatDate(c.occurredAt, "datetime")} · {c.accountName}{c.worshipServiceName ? ` · ${c.worshipServiceName}` : ""}</span>
              <span className="ml-auto"><IconButton icon={Printer} label="Termo de contagem (imprimir)" variant="outline" onClick={() => setPrinting(true)} /></span>
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-lg border p-3">
              <div><div className="text-xs text-muted-foreground">1º contador</div>{c.counterOneName ?? "—"}</div>
              <div><div className="text-xs text-muted-foreground">2º contador (conferência)</div>{c.counterTwoName ?? "—"}</div>
              <div><div className="text-xs text-muted-foreground">Contado</div><strong className="tabular-nums">{formatCents(editable ? total : c.countedTotalCents)}</strong></div>
              <div><div className="text-xs text-muted-foreground">Conferido</div><strong className="tabular-nums">{c.conferredTotalCents == null ? "—" : formatCents(c.conferredTotalCents)}</strong></div>
              {c.differenceCents ? <div className="col-span-2 text-red-700">Diferença {formatCents(c.differenceCents)} — {c.differenceReason}</div> : null}
            </div>

            {editable && (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <CategorySelect kind="INCOME" value={form.categoryId} onChange={(v) => setForm((f) => ({ ...f, categoryId: v }))} placeholder="Categoria" />
                  <NativeSelect value={form.method} onChange={(v) => setForm((f) => ({ ...f, method: v as LedgerPaymentMethod }))} options={METHODS} label="Forma de pagamento" />
                  <MoneyInput value={form.amount} onChange={(v) => setForm((f) => ({ ...f, amount: v }))} aria-label="Valor" />
                  <NativeSelect value={form.costCenterId} onChange={(v) => setForm((f) => ({ ...f, costCenterId: v }))} placeholder="Centro de custo (opcional)" options={(lookups?.costCenters ?? []).map((k) => ({ value: k.id, label: k.name }))} />
                  <MemberSelect value={form.memberId} onChange={(v) => setForm((f) => ({ ...f, memberId: v }))} placeholder="Membro (dízimo identificado)" />
                  <Input placeholder="Nº do envelope" maxLength={32} value={form.envelope} onChange={(e) => setForm((f) => ({ ...f, envelope: e.target.value }))} />
                </div>
                <Button type="button" variant="outline" className="w-full gap-2" onClick={addLine}><Plus className="h-4 w-4" aria-hidden="true" /> Adicionar linha</Button>
              </div>
            )}

            <ul className="divide-y rounded-lg border">
              {lines.length === 0 && <li className="p-3 text-muted-foreground">Nenhuma linha.</li>}
              {lines.map((l) => (
                <li key={l.key} className="flex items-center gap-2 p-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{l.categoryName}{l.memberId ? ` — ${l.memberName ?? "membro"}` : ""}</div>
                    <div className="text-xs text-muted-foreground">{PAYMENT_METHOD_LABELS[l.paymentMethod]}{l.envelopeNumber ? ` · envelope ${l.envelopeNumber}` : ""}</div>
                  </div>
                  <span className="tabular-nums">{formatCents(l.amountCents)}</span>
                  {editable && <IconButton icon={Trash2} label="Remover linha" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />}
                </li>
              ))}
            </ul>

            {editable && (
              <Button className="w-full gap-2" disabled={busy || lines.length === 0} onClick={() => void run(() => tithesApi.putLines(c.id, lines.map((l) => ({
                categoryId: l.categoryId, paymentMethod: l.paymentMethod, amountCents: l.amountCents,
                memberId: l.memberId ?? undefined, envelopeNumber: l.envelopeNumber || undefined, costCenterId: l.costCenterId || undefined, note: l.note || undefined,
              }))), "Contagem registrada. Falta a conferência.")}>
                <Save className="h-4 w-4" aria-hidden="true" /> Registrar contagem ({formatCents(total)})
              </Button>
            )}

            {c.status === "COUNTED" && canEdit && (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="font-medium">Conferência (outra pessoa)</div>
                <MoneyInput value={conferred} onChange={setConferred} aria-label="Total conferido" />
                {diff !== 0 && (
                  <Input placeholder={`Justificativa da diferença (${formatCents(diff)})`} maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} />
                )}
                <Button className="w-full gap-2" disabled={busy || conferred == null} onClick={() => void run(() => tithesApi.confer(c.id, { conferredTotalCents: conferred, differenceReason: diff !== 0 ? reason.trim() || undefined : undefined }), "Conferência registrada.")}>
                  <CheckCheck className="h-4 w-4" aria-hidden="true" /> Conferir
                </Button>
              </div>
            )}

            {c.status === "CONFERRED" && canAdmin && (
              <Button className="w-full gap-2" disabled={busy} onClick={() => void run(() => tithesApi.postCount(c.id), "Lançado no livro-caixa.")}>
                <Send className="h-4 w-4" aria-hidden="true" /> Lançar no caixa
              </Button>
            )}

            {c.status !== "CANCELED" && ((c.status === "POSTED" && canAdmin) || (c.status !== "POSTED" && canEdit)) && (
              canceling ? (
                <div className="space-y-2 rounded-lg border border-red-200 p-3">
                  <Input placeholder={c.status === "POSTED" ? "Motivo (os lançamentos serão estornados)" : "Motivo do cancelamento"} maxLength={255} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
                  <div className="flex gap-2">
                    <Button variant="destructive" disabled={busy || !cancelReason.trim()} onClick={() => void run(() => tithesApi.cancelCount(c.id, cancelReason.trim(), c.status === "POSTED"), "Contagem cancelada.")}>Confirmar cancelamento</Button>
                    <Button variant="outline" onClick={() => setCanceling(false)}>Voltar</Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" className="gap-2 text-red-700" onClick={() => setCanceling(true)}><Ban className="h-4 w-4" aria-hidden="true" /> Cancelar contagem</Button>
              )
            )}
          </div>
        )}
        {printing && c && <PrintOverlay onClose={() => setPrinting(false)}><CountTermPage c={c} /></PrintOverlay>}
      </SheetContent>
    </Sheet>
  );
}
