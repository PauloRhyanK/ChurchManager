import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, HandCoins, Loader2, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, StatGrid, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents } from "@/lib/format";
import { AccountSelect, LEDGER_KEY, useInvalidateLedger, useLedgerLookups } from "../shared";
import { budgetApi, type RemittanceRow } from "../budget/api";
import { flattenCategories } from "../budget/xlsx";

const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 7);

/** Repasse para a sede ou convenção: percentual, categorias da base e o relatório mensal. */
export function RemittanceTab() {
  const invalidate = useInvalidateLedger();
  const { data: lookups } = useLedgerLookups();
  const cfg = useQuery({ queryKey: [...LEDGER_KEY, "remittance", "config"], queryFn: budgetApi.remittanceConfig });
  const [percent, setPercent] = useState("");
  const [cats, setCats] = useState<string[]>([]);
  const [month, setMonth] = useState(thisMonth());
  const [accountId, setAccountId] = useState("");
  // Sem escolha: a padrão ou a primeira. A tela mostra a mesma conta que será usada.
  const payAccount = lookups?.accounts.find((a) => a.id === accountId) ?? lookups?.accounts.find((a) => a.isDefault) ?? lookups?.accounts[0];
  const [generating, setGenerating] = useState<RemittanceRow | null>(null);

  useEffect(() => {
    if (cfg.data) {
      setPercent(cfg.data.percentBps == null ? "" : String(cfg.data.percentBps / 100).replace(".", ","));
      setCats(cfg.data.categoryIds);
    }
  }, [cfg.data]);

  const report = useQuery({
    queryKey: [...LEDGER_KEY, "remittance", "report", month, cfg.data?.percentBps, cfg.data?.categoryIds.join(",")],
    queryFn: () => budgetApi.remittanceReport(month),
    enabled: /^\d{4}-\d{2}$/.test(month),
  });
  const incomeCats = flattenCategories(lookups?.categories ?? []).filter((c) => c.kind === "INCOME");

  const save = useMutation({
    mutationFn: () => {
      const n = percent.trim() === "" ? null : Math.round(Number(percent.replace(",", ".")) * 100);
      if (n !== null && (!Number.isFinite(n) || n < 0 || n > 10000)) throw new Error("Use um percentual de 0 a 100.");
      return budgetApi.putRemittanceConfig({ percentBps: n, categoryIds: cats });
    },
    onSuccess: async () => {
      await invalidate();
      toast.success("Repasse configurado.");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const r = report.data;
  const rows = r && r.hasBranches ? r.rows : [];

  return (
    <div className="space-y-6">
      <div className="max-w-2xl space-y-4">
        <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
          <div className="space-y-1.5">
            <Label className="text-xs">Percentual do repasse</Label>
            <div className="flex items-center gap-2">
              <Input value={percent} onChange={(e) => setPercent(e.target.value)} inputMode="decimal" placeholder="Ex.: 10" aria-label="Percentual do repasse" />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Receitas que formam a base {cfg.data?.isDefault && cats.length === 0 && "(padrão: dízimos e ofertas)"}</Label>
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-md border p-2">
              {incomeCats.map((c) => {
                const on = cats.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setCats(on ? cats.filter((x) => x !== c.id) : [...cats, c.id])}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
                  >
                    {c.path}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <Button size="sm" className="gap-2" onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
          Salvar
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Label htmlFor="rem-month" className="text-sm font-semibold">
          Repasse do mês
        </Label>
        <Input id="rem-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-44" />
        <div className="w-full sm:w-64">
          <AccountSelect value={payAccount?.id ?? ""} onChange={setAccountId} placeholder="Conta que paga o repasse" />
        </div>
      </div>

      {report.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : r && !r.configured ? (
        <EmptyState compact icon={HandCoins} title="Defina o percentual" description="Informe o percentual e (se quiser) as categorias da base, e salve." />
      ) : r ? (
        <>
          <StatGrid
            columns={4}
            items={[
              { title: "Base do mês", value: formatCents(r.total.baseCents), icon: HandCoins, hint: "Receitas das categorias da base que entraram no caixa no mês." },
              { title: `Devido (${(r.percentBps ?? 0) / 100}%)`, value: formatCents(r.total.dueCents), icon: CalendarClock },
              { title: "Já pago", value: formatCents(r.total.paidCents), icon: HandCoins, hint: "Lançamentos pagos na categoria Convenção ou sede, com competência no mês." },
              { title: "Saldo a repassar", value: formatCents(r.total.balanceCents), icon: CalendarClock, changeType: r.total.balanceCents > 0 ? "negative" : "positive", change: r.total.openCents ? `${formatCents(r.total.openCents)} já lançado a pagar` : undefined },
            ]}
          />
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Recorte</th>
                  <th className="px-3 py-2 text-right font-medium">Base</th>
                  <th className="px-3 py-2 text-right font-medium">Devido</th>
                  <th className="px-3 py-2 text-right font-medium">Pago</th>
                  <th className="px-3 py-2 text-right font-medium">Saldo</th>
                  <th className="w-44 px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {(rows.length ? rows : [r.total]).map((row) => (
                  <tr key={row.branchId ?? "all"} className="border-t">
                    <td className="px-3 py-2 font-medium">{row.branchName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCents(row.baseCents)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCents(row.dueCents)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCents(row.paidCents)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCents(row.balanceCents)}</td>
                    <td className="px-3 py-2 text-right">
                      {row.generated ? (
                        <StatusBadge label={row.generated.status === "PAID" ? "Pago" : "A pagar gerado"} tone={row.generated.status === "PAID" ? "success" : "info"} />
                      ) : (
                        <Button size="sm" variant="outline" disabled={row.balanceCents <= 0 || !r.hasCategory} onClick={() => setGenerating(row)}>
                          Gerar a pagar
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!r.hasCategory && <p className="text-xs text-amber-600">Falta a categoria "Convenção ou sede": aplique o plano de contas padrão na aba Plano de contas.</p>}
        </>
      ) : null}

      <ConfirmDialog
        open={!!generating}
        onOpenChange={(o) => !o && setGenerating(null)}
        title="Gerar lançamento a pagar?"
        description={generating ? `Despesa de ${formatCents(generating.balanceCents)} em Convenção ou sede (${generating.branchName}), a pagar pela conta ${payAccount?.name ?? "—"}.` : undefined}
        confirmLabel="Gerar"
        onConfirm={async () => {
          if (!generating) return;
          if (!payAccount) throw new Error("Cadastre uma conta antes.");
          const out = await budgetApi.generateRemittance({ month, accountId: payAccount.id, branchId: generating.branchId });
          await invalidate();
          toast.success(out.created ? "Lançamento a pagar criado em A pagar e a receber." : "Esse repasse já tinha sido gerado.");
        }}
      />
    </div>
  );
}
