/** Lê CSV (`;` ou `,`, aspas) em linhas de texto. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function cellText(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

/** Lê o arquivo escolhido (CSV ou XLSX) como matriz de textos; a primeira linha é o cabeçalho. */
export async function readSpreadsheet(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) return parseCsv(await file.text());
  if (!name.endsWith(".xlsx")) throw new Error("Use um arquivo .xlsx ou .csv.");
  const mod = (await import("read-excel-file/browser")) as unknown as {
    readSheet: (f: File) => Promise<unknown>;
  };
  let data = (await mod.readSheet(file)) as unknown;
  if (Array.isArray(data) && data[0] && !Array.isArray(data[0]) && typeof data[0] === "object" && "data" in (data[0] as object)) {
    data = (data[0] as { data: unknown[][] }).data;
  }
  return (data as unknown[][])
    .map((r) => r.map(cellText))
    .filter((r) => r.some((c) => c.trim() !== ""));
}

/** Normaliza para comparar nomes de coluna e campos. */
export const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
