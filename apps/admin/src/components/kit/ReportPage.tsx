import { BarChart3, Printer, Table2, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { exportCellText, exportTable, type ExportCell, type ExportColumn } from "@/lib/export";
import { escapeHtml, printHtml } from "@/lib/print";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { DataTable } from "./DataTable";
import { ExportMenu } from "./ExportMenu";
import { IconButton } from "./IconButton";
import { PageShell, type PageShellProps } from "./PageShell";
import { StatGrid, type StatItem } from "./StatGrid";

export interface ReportColumn<T> {
  id: string;
  header: string;
  /** Valor na planilha e na impressão (número fica número no XLSX). */
  value: (row: T) => ExportCell;
  /** Na tela; padrão: `value` como texto. */
  cell?: (row: T) => ReactNode;
  /** Na impressão; padrão: `value` como texto. Use para "R$ 1.234,56". */
  print?: (row: T) => string;
  align?: "left" | "center" | "right";
  /** Largura no XLSX, em caracteres. */
  width?: number;
  /** Formato do número no XLSX (ex.: "#,##0.00"). */
  format?: string;
}

export interface ReportPageProps<T> {
  title: string;
  description?: string;
  icon?: LucideIcon;
  back?: PageShellProps["back"];
  /** Normalmente uma `FilterBar` com período. */
  filters?: ReactNode;
  /** Indicadores acima do relatório. */
  summary?: StatItem[];
  /** Um `ChartCard`. Com gráfico e tabela, aparece a troca de visão. */
  chart?: ReactNode;
  columns: ReportColumn<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  /** Linha de totais (mesmo formato das linhas), em negrito no fim, na exportação e na impressão. */
  totalsRow?: T;
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  emptyText?: string;
  /** Nome do arquivo exportado, sem extensão. */
  fileName: string;
  /** Linha abaixo do título na impressão (ex.: "Dezembro de 2026 · Sede"). */
  printSubtitle?: string;
  /** Ações extras no cabeçalho, antes de exportar/imprimir. */
  actions?: ReactNode;
  /** Sem a casca do painel (para usar dentro de uma aba). */
  bare?: boolean;
}

/** Relatório padrão: filtros, indicadores, gráfico ou tabela, exportar (XLSX/CSV) e imprimir. */
export function ReportPage<T>({
  title,
  description,
  icon,
  back,
  filters,
  summary,
  chart,
  columns,
  rows,
  rowKey,
  totalsRow,
  isLoading,
  error,
  onRetry,
  emptyText = "Nenhum dado para os filtros escolhidos.",
  fileName,
  printSubtitle,
  actions,
  bare,
}: ReportPageProps<T>) {
  const [view, setView] = useState<"chart" | "table">(chart ? "chart" : "table");
  const list = rows ?? [];
  const hasData = list.length > 0;
  const textOf = (column: ReportColumn<T>, row: T) => column.print?.(row) ?? exportCellText(column.value(row));

  async function handleExport(format: "csv" | "xlsx") {
    const exportColumns: ExportColumn<T>[] = columns.map((c) => ({
      header: c.header,
      value: c.value,
      width: c.width,
      format: c.format,
    }));
    await exportTable(format, fileName, exportColumns, totalsRow ? [...list, totalsRow] : list, { sheetName: title });
  }

  function handlePrint() {
    const head = columns
      .map((c) => `<th style="text-align:${c.align ?? "left"}">${escapeHtml(c.header)}</th>`)
      .join("");
    const line = (row: T, bold = false) =>
      `<tr${bold ? ' class="total"' : ""}>${columns
        .map((c) => `<td style="text-align:${c.align ?? "left"}">${escapeHtml(textOf(c, row))}</td>`)
        .join("")}</tr>`;
    const body = list.map((row) => line(row)).join("") + (totalsRow ? line(totalsRow, true) : "");
    const cards = (summary ?? [])
      .map((s) => `<div class="card"><span>${escapeHtml(s.title)}</span><strong>${escapeHtml(s.value)}</strong></div>`)
      .join("");
    const printedAt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date());
    const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px;color:#191919;font-size:12px}
h1{font-size:18px;margin:0 0 4px}p.sub{color:#666;margin:0 0 16px}
.cards{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}.card{border:1px solid #e7e7e7;border-radius:8px;padding:8px 12px}
.card span{display:block;color:#666;font-size:11px}.card strong{font-size:14px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #e7e7e7;padding:6px 8px;font-variant-numeric:tabular-nums}
th{background:#f5f5f5;font-weight:600}tr.total td{font-weight:700;border-top:2px solid #c2c2c2}
footer{margin-top:16px;color:#666;font-size:10px}
</style></head><body>
<h1>${escapeHtml(title)}</h1>${printSubtitle ? `<p class="sub">${escapeHtml(printSubtitle)}</p>` : ""}
${cards ? `<div class="cards">${cards}</div>` : ""}
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
<footer>Impresso em ${escapeHtml(printedAt)}</footer>
</body></html>`;
    if (!printHtml(html)) toast.error("O navegador bloqueou a janela de impressão. Libere os pop-ups deste site.");
  }

  const headerActions = (
    <>
      {actions}
      {chart && (
        <div role="group" aria-label="Visão" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
          <IconButton
            icon={BarChart3}
            label="Ver gráfico"
            size="icon"
            variant={view === "chart" ? "secondary" : "ghost"}
            className={cn("h-8 w-8", view === "chart" && "bg-background shadow-sm")}
            aria-pressed={view === "chart"}
            onClick={() => setView("chart")}
          />
          <IconButton
            icon={Table2}
            label="Ver tabela"
            size="icon"
            variant={view === "table" ? "secondary" : "ghost"}
            className={cn("h-8 w-8", view === "table" && "bg-background shadow-sm")}
            aria-pressed={view === "table"}
            onClick={() => setView("table")}
          />
        </div>
      )}
      <IconButton icon={Printer} label="Imprimir" variant="outline" disabled={!hasData} onClick={handlePrint} />
      <ExportMenu onExport={handleExport} disabled={!hasData} />
    </>
  );

  const table =
    isLoading || error || !hasData ? (
      <DataTable
        columns={columns.map((c) => ({
          id: c.id,
          header: c.header,
          cell: (row: T) => c.cell?.(row) ?? textOf(c, row),
          align: c.align,
        }))}
        data={list}
        rowKey={rowKey}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        empty={{ title: emptyText }}
      />
    ) : (
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead
                  key={c.id}
                  className={cn(
                    "whitespace-nowrap",
                    c.align === "right" && "text-right",
                    c.align === "center" && "text-center",
                  )}
                >
                  {c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((c) => (
                  <TableCell
                    key={c.id}
                    className={cn(
                      "tabular-nums",
                      c.align === "right" && "text-right",
                      c.align === "center" && "text-center",
                    )}
                  >
                    {c.cell?.(row) ?? textOf(c, row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          {totalsRow && (
            <TableFooter>
              <TableRow className="hover:bg-transparent">
                {columns.map((c) => (
                  <TableCell
                    key={c.id}
                    className={cn(
                      "font-semibold tabular-nums",
                      c.align === "right" && "text-right",
                      c.align === "center" && "text-center",
                    )}
                  >
                    {c.cell?.(totalsRow) ?? textOf(c, totalsRow)}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
    );

  return (
    <PageShell title={title} description={description} icon={icon} back={back} actions={headerActions} bare={bare}>
      {filters}
      {summary && summary.length > 0 && <StatGrid items={summary} loading={isLoading} />}
      {chart && view === "chart" ? chart : table}
    </PageShell>
  );
}
