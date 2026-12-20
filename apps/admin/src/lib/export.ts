/** Exportação de tabelas: CSV (abre direto no Excel em pt-BR) e XLSX (carregado sob demanda). */

export type ExportCell = string | number | boolean | Date | null | undefined;

export interface ExportColumn<T> {
  header: string;
  value: (row: T) => ExportCell;
  /** Largura da coluna no XLSX, em caracteres. */
  width?: number;
  /** Formato dos números no XLSX (ex.: "#,##0.00" para reais). */
  format?: string;
}

export type ExportFormat = "csv" | "xlsx";

function csvText(cell: ExportCell): string {
  if (cell == null) return "";
  if (cell instanceof Date) return cell.toISOString();
  if (typeof cell === "number") return String(cell).replace(".", ",");
  if (typeof cell === "boolean") return cell ? "Sim" : "Não";
  // Texto que começa com = + - @ é lido como fórmula pelo Excel: neutraliza.
  return /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
}

/** Monta o CSV. Separador padrão ";" (o que o Excel em pt-BR espera); números com vírgula decimal. */
export function toCsv(rows: ExportCell[][], delimiter = ";"): string {
  return rows.map((row) => row.map((cell) => `"${csvText(cell).replace(/"/g, '""')}"`).join(delimiter)).join("\r\n");
}

function downloadBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function withExtension(fileName: string, extension: string) {
  return fileName.toLowerCase().endsWith(`.${extension}`) ? fileName : `${fileName}.${extension}`;
}

export function downloadCsv(fileName: string, rows: ExportCell[][], delimiter = ";") {
  // BOM para o Excel reconhecer UTF-8.
  const blob = new Blob(["\uFEFF" + toCsv(rows, delimiter)], { type: "text/csv;charset=utf-8;" });
  downloadBlob(withExtension(fileName, "csv"), blob);
}

export interface XlsxOptions {
  sheetName?: string;
  /** Largura de cada coluna, em caracteres. */
  columnWidths?: (number | undefined)[];
  /** Formato dos números de cada coluna (ex.: "#,##0.00"). */
  columnFormats?: (string | undefined)[];
  /** A primeira linha é cabeçalho: sai em negrito e fica fixa. Padrão: true. */
  headerRow?: boolean;
}

/** Gera e baixa um XLSX. A biblioteca só é baixada na primeira exportação. */
export async function downloadXlsx(fileName: string, rows: ExportCell[][], options: XlsxOptions = {}) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const headerRow = options.headerRow ?? true;
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const data = rows.map((row, rowIndex) =>
    row.map((cell, columnIndex) => {
      const value = cell ?? undefined;
      if (headerRow && rowIndex === 0)
        return { value: value == null ? "" : String(value), fontWeight: "bold" as const };
      if (value instanceof Date) return { value, type: Date, format: "dd/mm/yyyy" };
      const format = options.columnFormats?.[columnIndex];
      if (typeof value === "number" && format) return { value, type: Number, format };
      return value;
    }),
  );
  const columns = Array.from({ length: width }, (_, i) => ({
    width:
      options.columnWidths?.[i] ?? Math.min(48, Math.max(10, ...rows.map((row) => String(row[i] ?? "").length + 2))),
  }));
  await writeXlsxFile(data, {
    sheet: (options.sheetName ?? "Dados").slice(0, 31),
    columns,
    stickyRowsCount: headerRow ? 1 : undefined,
  }).toFile(withExtension(fileName, "xlsx"));
}

/** Cabeçalho + uma linha por item, a partir das colunas declaradas. */
export function buildExportRows<T>(columns: ExportColumn<T>[], items: T[]): ExportCell[][] {
  return [columns.map((c) => c.header), ...items.map((item) => columns.map((c) => c.value(item)))];
}

/** Exporta uma lista no formato pedido. `fileName` vai sem extensão. */
export async function exportTable<T>(
  format: ExportFormat,
  fileName: string,
  columns: ExportColumn<T>[],
  items: T[],
  options: XlsxOptions = {},
) {
  const rows = buildExportRows(columns, items);
  if (format === "csv") {
    downloadCsv(fileName, rows);
    return;
  }
  await downloadXlsx(fileName, rows, {
    columnWidths: columns.map((c) => c.width),
    columnFormats: columns.map((c) => c.format),
    ...options,
  });
}

/** Valor de exportação como texto de tela/impressão (pt-BR). */
export function exportCellText(cell: ExportCell): string {
  if (cell == null) return "";
  if (cell instanceof Date) return new Intl.DateTimeFormat("pt-BR").format(cell);
  if (typeof cell === "number") return cell.toLocaleString("pt-BR");
  if (typeof cell === "boolean") return cell ? "Sim" : "Não";
  return cell;
}
