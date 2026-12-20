import { useQuery } from "@tanstack/react-query";
import { ArrowDownCircle, ArrowUpCircle, FileSignature, Printer, Scale, Wallet } from "lucide-react";
import { toast } from "sonner";
import { ExportMenu, IconButton, PageShell, StatGrid } from "@/components/kit";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getApiErrorMessage } from "@/lib/api";
import { downloadCsv, downloadXlsx, type ExportCell } from "@/lib/export";
import { formatCents, formatDate } from "@/lib/format";
import { escapeHtml, printHtml } from "@/lib/print";
import { cn } from "@/lib/utils";
import { LEDGER_KEY } from "../shared";
import { reportsApi, type AccountabilityData, type GroupRow } from "./api";
import { ReportFilters, periodText, useReportFilters, monthRange } from "./filters";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="border-0 shadow-sm">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">{children}</CardContent>
    </Card>
  );
}

function GroupTable({ rows, total }: { rows: GroupRow[]; total: number }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nada no período.</p>;
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map((r) => (
          <tr key={r.categoryId ?? r.name} className="border-b last:border-0">
            <td className="py-2 pr-3">{r.name}</td>
            <td className="py-2 text-right tabular-nums">{formatCents(r.totalCents)}</td>
          </tr>
        ))}
        <tr className="border-t-2 font-semibold">
          <td className="py-2 pr-3">Total</td>
          <td className="py-2 text-right tabular-nums">{formatCents(total)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function exportRows(d: AccountabilityData): ExportCell[][] {
  const rows: ExportCell[][] = [["Prestação de contas", periodText(d.period, d.basis)], []];
  rows.push(["Contas", "Saldo inicial", "Saldo final"]);
  d.accounts.forEach((a) => rows.push([a.name, a.openingCents / 100, a.closingCents / 100]));
  rows.push(["Total", d.openingCents / 100, d.closingCents / 100], []);
  rows.push(["Receitas por grupo", "Valor"]);
  d.incomeGroups.forEach((g) => rows.push([g.name, g.totalCents / 100]));
  rows.push(["Total de receitas", d.incomeCents / 100], []);
  rows.push(["Despesas por grupo", "Valor"]);
  d.expenseGroups.forEach((g) => rows.push([g.name, g.totalCents / 100]));
  rows.push(["Total de despesas", d.expenseCents / 100], ["Resultado do período", d.resultCents / 100], []);
  rows.push(["Maiores despesas", "Data", "Categoria", "Fornecedor", "Valor"]);
  d.topExpenses.forEach((e) => rows.push([e.description, formatDate(e.date), e.categoryName ?? "", e.contactName ?? "", e.amountCents / 100]));
  return rows;
}

function printHtmlOf(d: AccountabilityData) {
  const money = (c: number) => escapeHtml(formatCents(c));
  const table = (head: string[], body: string[][], totalRow?: string[]) =>
    `<table><thead><tr>${head.map((h, i) => `<th style="text-align:${i === 0 ? "left" : "right"}">${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${body
      .map((r) => `<tr>${r.map((c, i) => `<td style="text-align:${i === 0 ? "left" : "right"}">${c}</td>`).join("")}</tr>`)
      .join("")}${totalRow ? `<tr class="total">${totalRow.map((c, i) => `<td style="text-align:${i === 0 ? "left" : "right"}">${c}</td>`).join("")}</tr>` : ""}</tbody></table>`;
  const groups = (rows: GroupRow[], total: number) =>
    table(["Grupo", "Valor"], rows.map((g) => [escapeHtml(g.name), money(g.totalCents)]), ["Total", money(total)]);
  const printedAt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date());
  const sign = (role: string) => `<div class="sign"><div class="line"></div><span>${role}</span></div>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Prestação de contas</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:28px;color:#191919;font-size:12px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:20px 0 6px}p.sub{color:#666;margin:0 0 12px}
.cards{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.card{border:1px solid #e7e7e7;border-radius:8px;padding:8px 12px}
.card span{display:block;color:#666;font-size:11px}.card strong{font-size:14px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #e7e7e7;padding:5px 8px;font-variant-numeric:tabular-nums}
th{background:#f5f5f5;font-weight:600}tr.total td{font-weight:700;border-top:2px solid #c2c2c2}
.signs{display:flex;gap:32px;margin-top:64px;page-break-inside:avoid}.sign{flex:1;text-align:center}.sign .line{border-top:1px solid #191919;margin-bottom:6px}
footer{margin-top:24px;color:#666;font-size:10px}
</style></head><body>
<h1>Prestação de contas</h1><p class="sub">${escapeHtml(periodText(d.period, d.basis))}</p>
<div class="cards">
<div class="card"><span>Saldo inicial</span><strong>${money(d.openingCents)}</strong></div>
<div class="card"><span>Receitas</span><strong>${money(d.incomeCents)}</strong></div>
<div class="card"><span>Despesas</span><strong>${money(d.expenseCents)}</strong></div>
<div class="card"><span>Resultado</span><strong>${money(d.resultCents)}</strong></div>
<div class="card"><span>Saldo final</span><strong>${money(d.closingCents)}</strong></div></div>
<h2>Saldos por conta</h2>${table(["Conta", "Saldo inicial", "Saldo final"], d.accounts.map((a) => [escapeHtml(a.name), money(a.openingCents), money(a.closingCents)]), ["Total", money(d.openingCents), money(d.closingCents)])}
<h2>Receitas por grupo</h2>${groups(d.incomeGroups, d.incomeCents)}
<h2>Despesas por grupo</h2>${groups(d.expenseGroups, d.expenseCents)}
<h2>Maiores despesas</h2>${d.topExpenses.length ? table(["Descrição", "Data", "Fornecedor", "Valor"], d.topExpenses.map((e) => [escapeHtml(e.description), escapeHtml(formatDate(e.date)), escapeHtml(e.contactName ?? "—"), money(e.amountCents)])) : "<p>Nenhuma despesa no período.</p>"}
<div class="signs">${sign("Tesoureiro(a)")}${sign("Pastor(a)")}${sign("Conselho fiscal")}</div>
<footer>Impresso em ${escapeHtml(printedAt)}</footer></body></html>`;
}

/** Resumo do período para conselho e assembleia, com espaço para as três assinaturas. */
export default function AccountabilityReport() {
  const { state, set, defaults } = useReportFilters(monthRange(0));
  const q = useQuery({
    queryKey: [...LEDGER_KEY, "reports", "accountability", state],
    queryFn: () =>
      reportsApi.accountability({ from: state.from, to: state.to, branchId: state.branchId, accountId: state.accountId, basis: state.basis }),
  });
  const d = q.data;
  const name = `prestacao-de-contas-${state.from}-a-${state.to}`;

  async function onExport(format: "csv" | "xlsx") {
    if (!d) return;
    const rows = exportRows(d);
    if (format === "csv") downloadCsv(name, rows);
    else await downloadXlsx(name, rows, { sheetName: "Prestação de contas", headerRow: false, columnWidths: [40, 16, 24, 24, 16] });
  }

  return (
    <PageShell
      title="Prestação de contas"
      description="Resumo do período para o conselho e a assembleia, pronto para imprimir e assinar."
      icon={FileSignature}
      back={{ to: "/financeiro/relatorios", label: "Relatórios" }}
      actions={
        <>
          <IconButton icon={Printer} label="Imprimir" variant="outline" disabled={!d} onClick={() => d && !printHtml(printHtmlOf(d)) && toast.error("O navegador bloqueou a janela de impressão. Libere os pop-ups deste site.")} />
          <ExportMenu onExport={onExport} disabled={!d} />
        </>
      }
    >
      <ReportFilters state={state} set={set} defaults={defaults} show={{ account: true, basis: true }} />
      {q.error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{getApiErrorMessage(q.error)}</div>
      ) : (
        <>
          <StatGrid
            loading={q.isLoading}
            columns={2}
            items={
              d
                ? [
                    { title: "Saldo inicial", value: formatCents(d.openingCents), icon: Wallet, hint: "Saldo das contas na véspera do início do período." },
                    { title: "Receitas", value: formatCents(d.incomeCents), icon: ArrowUpCircle, iconColor: "bg-emerald-100 text-emerald-700" },
                    { title: "Despesas", value: formatCents(d.expenseCents), icon: ArrowDownCircle, iconColor: "bg-orange-100 text-orange-700" },
                    { title: "Saldo final", value: formatCents(d.closingCents), icon: Scale, change: `Resultado do período: ${formatCents(d.resultCents)}`, changeType: d.resultCents >= 0 ? "positive" : "negative" },
                  ]
                : []
            }
          />
          {d && (
            <>
              <Block title="Saldos por conta">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Conta</th>
                      <th className="px-3 py-2 text-right font-medium">Saldo inicial</th>
                      <th className="py-2 pl-3 text-right font-medium">Saldo final</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.accounts.map((a) => (
                      <tr key={a.id} className="border-b last:border-0">
                        <td className="py-2 pr-3">{a.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatCents(a.openingCents)}</td>
                        <td className={cn("py-2 pl-3 text-right tabular-nums", a.closingCents < 0 && "text-red-700")}>{formatCents(a.closingCents)}</td>
                      </tr>
                    ))}
                    <tr className="border-t-2 font-semibold">
                      <td className="py-2 pr-3">Total</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCents(d.openingCents)}</td>
                      <td className="py-2 pl-3 text-right tabular-nums">{formatCents(d.closingCents)}</td>
                    </tr>
                  </tbody>
                </table>
              </Block>
              <div className="grid gap-4 lg:grid-cols-2">
                <Block title="Receitas por grupo">
                  <GroupTable rows={d.incomeGroups} total={d.incomeCents} />
                </Block>
                <Block title="Despesas por grupo">
                  <GroupTable rows={d.expenseGroups} total={d.expenseCents} />
                </Block>
              </div>
              <Block title="Maiores despesas">
                {d.topExpenses.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma despesa no período.</p>
                ) : (
                  <ul className="divide-y">
                    {d.topExpenses.map((e) => (
                      <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="truncate">{e.description}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(e.date)}
                            {e.contactName ? ` · ${e.contactName}` : ""}
                            {e.categoryName ? ` · ${e.categoryName}` : ""}
                          </p>
                        </div>
                        <span className="flex-none font-medium tabular-nums">{formatCents(e.amountCents)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Block>
              <div className="grid gap-8 pt-6 sm:grid-cols-3 print:hidden">
                {["Tesoureiro(a)", "Pastor(a)", "Conselho fiscal"].map((r) => (
                  <div key={r} className="text-center text-sm text-muted-foreground">
                    <div className="mb-1 border-t border-foreground/40" />
                    {r}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </PageShell>
  );
}
