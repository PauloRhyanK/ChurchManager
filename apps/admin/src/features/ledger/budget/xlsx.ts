import type { LedgerCategoryNode, LedgerCostCenter } from "../shared";
import type { GridRow } from "./api";
import { MONTH_SHORT } from "../payables/dates";

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

export interface FlatCategory {
  id: string;
  kind: "INCOME" | "EXPENSE";
  /** "Pai › Filha" ou só o nome. */
  path: string;
  name: string;
}

export function flattenCategories(tree: LedgerCategoryNode[]): FlatCategory[] {
  const out: FlatCategory[] = [];
  for (const n of tree) {
    out.push({ id: n.id, kind: n.kind, path: n.name, name: n.name });
    for (const c of n.children) out.push({ id: c.id, kind: c.kind, path: `${n.name} › ${c.name}`, name: c.name });
  }
  return out;
}

const HEADER = ["Categoria", "Centro de custo", ...MONTH_SHORT.map((m) => m.charAt(0).toUpperCase() + m.slice(1)), "Total"];

/** Baixa o orçamento em XLSX: abas Entradas e Saídas, valores em reais. */
export async function exportBudgetXlsx(fileName: string, rows: GridRow[], cats: FlatCategory[], costCenters: LedgerCostCenter[]) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const catById = new Map(cats.map((c) => [c.id, c]));
  const ccById = new Map(costCenters.map((c) => [c.id, c.name]));
  const sheetData = (kind: "INCOME" | "EXPENSE") => {
    const body = rows
      .filter((r) => catById.get(r.categoryId)?.kind === kind)
      .map((r) => {
        const total = r.months.reduce((a, b) => a + b, 0) / 100;
        return [
          { value: catById.get(r.categoryId)!.path },
          { value: r.costCenterId ? (ccById.get(r.costCenterId) ?? "") : "" },
          ...r.months.map((m) => ({ value: m / 100, type: Number, format: "#,##0.00" })),
          { value: total, type: Number, format: "#,##0.00", fontWeight: "bold" as const },
        ];
      });
    return [HEADER.map((h) => ({ value: h, fontWeight: "bold" as const })), ...body];
  };
  const columns = [{ width: 36 }, { width: 22 }, ...Array.from({ length: 13 }, () => ({ width: 12 }))];
  await writeXlsxFile(
    [
      { sheet: "Entradas", data: sheetData("INCOME"), columns, stickyRowsCount: 1 },
      { sheet: "Saídas", data: sheetData("EXPENSE"), columns, stickyRowsCount: 1 },
    ],
  ).toFile(`${fileName}.xlsx`);
}

export interface XlsxImportResult {
  rows: GridRow[];
  problems: string[];
}

function toCents(v: unknown): number {
  if (typeof v === "number") return Math.max(0, Math.round(v * 100));
  if (typeof v === "string") {
    const t = v.replace(/R\$|\s/g, "");
    const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
    return Number.isFinite(n) ? Math.max(0, Math.round(n * 100)) : 0;
  }
  return 0;
}

/** Lê o XLSX no formato do export (abas Entradas e Saídas) e liga categorias e centros de custo pelo nome. */
export async function importBudgetXlsx(file: File, cats: FlatCategory[], costCenters: LedgerCostCenter[]): Promise<XlsxImportResult> {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const sheets = (await readXlsxFile(file)) as unknown as { sheet: string; data: unknown[][] }[];
  const problems: string[] = [];
  const merged = new Map<string, GridRow>();
  const byPath = new Map<string, FlatCategory>();
  for (const c of cats) {
    byPath.set(`${c.kind}|${norm(c.path)}`, c);
    if (!byPath.has(`${c.kind}|${norm(c.name)}`)) byPath.set(`${c.kind}|${norm(c.name)}`, c);
  }
  const ccByName = new Map(costCenters.map((c) => [norm(c.name), c.id]));
  const wanted: [string, "INCOME" | "EXPENSE"][] = [
    ["entradas", "INCOME"],
    ["saidas", "EXPENSE"],
  ];
  let found = 0;
  for (const [sheetName, kind] of wanted) {
    const sheet = sheets.find((s) => norm(s.sheet) === sheetName);
    if (!sheet) continue;
    found += 1;
    sheet.data.slice(1).forEach((row, i) => {
      const label = String(row[0] ?? "").trim();
      if (!label || /^total/i.test(label)) return;
      const cat = byPath.get(`${kind}|${norm(label)}`);
      if (!cat) {
        problems.push(`${sheet.sheet}, linha ${i + 2}: categoria "${label}" não existe.`);
        return;
      }
      const ccName = String(row[1] ?? "").trim();
      let costCenterId: string | null = null;
      if (ccName) {
        costCenterId = ccByName.get(norm(ccName)) ?? null;
        if (!costCenterId) problems.push(`${sheet.sheet}, linha ${i + 2}: centro de custo "${ccName}" não existe (linha importada sem ele).`);
      }
      const months = Array.from({ length: 12 }, (_, m) => toCents(row[2 + m]));
      const key = `${cat.id}|${costCenterId ?? ""}`;
      const prev = merged.get(key);
      merged.set(key, { categoryId: cat.id, costCenterId, months: prev ? prev.months.map((v, m) => v + months[m]) : months });
    });
  }
  if (!found) throw new Error('A planilha precisa ter as abas "Entradas" e "Saídas" (use a exportada como modelo).');
  return { rows: [...merged.values()], problems };
}
