import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, History, Percent, Plus, Repeat, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { IconButton, MoneyInput } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents } from "@/lib/format";
import { CategorySelect, useInvalidateLedger, useLedgerLookups } from "../shared";
import { MONTH_SHORT } from "../payables/dates";
import { BUDGET_KEY, budgetApi, type BudgetGrid, type GridRow } from "./api";
import { exportBudgetXlsx, flattenCategories, importBudgetXlsx } from "./xlsx";

const NONE = "__none__";
const zero = () => Array<number>(12).fill(0);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const rowKey = (r: { categoryId: string; costCenterId: string | null }) => `${r.categoryId}|${r.costCenterId ?? ""}`;

export function GridEditor({ grid, canEdit }: { grid: BudgetGrid; canEdit: boolean }) {
  const invalidate = useInvalidateLedger();
  const { data: lookups } = useLedgerLookups();
  const cats = useMemo(() => flattenCategories(lookups?.categories ?? []), [lookups]);
  const catById = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats]);
  const costCenters = lookups?.costCenters ?? [];
  const [rows, setRows] = useState<GridRow[]>(grid.rows);
  const [dirty, setDirty] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [newCc, setNewCc] = useState("");
  const [pct, setPct] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRows(grid.rows);
    setDirty(false);
  }, [grid]);

  const edit = (next: GridRow[]) => {
    setRows(next);
    setDirty(true);
  };
  const setCell = (key: string, m: number, v: number | null) =>
    edit(rows.map((r) => (rowKey(r) === key ? { ...r, months: r.months.map((x, i) => (i === m ? (v ?? 0) : x)) } : r)));

  const save = useMutation({
    mutationFn: () => budgetApi.putGrid(grid.budget.id, rows),
    onSuccess: async () => {
      await invalidate();
      setDirty(false);
      toast.success("Orçamento salvo.");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const prev = useQuery({ queryKey: [...BUDGET_KEY, "actuals", grid.budget.id, grid.budget.year - 1], queryFn: () => budgetApi.actuals(grid.budget.id, grid.budget.year - 1), enabled: false });

  async function copyPrevious() {
    const r = await prev.refetch();
    if (!r.data?.rows.length) {
      toast.info(`Sem realizado em ${grid.budget.year - 1}.`);
      return;
    }
    const map = new Map(rows.map((x) => [rowKey(x), x]));
    for (const a of r.data.rows) {
      const k = rowKey({ categoryId: a.categoryId, costCenterId: null });
      map.set(k, { categoryId: a.categoryId, costCenterId: null, months: a.months.map((v) => Math.max(0, v)) });
    }
    edit([...map.values()]);
    toast.success(`Valores de ${grid.budget.year - 1} copiados. Confira e salve.`);
  }

  function adjust() {
    const n = Number(pct.replace(",", "."));
    if (!Number.isFinite(n) || n <= -100 || n > 1000) {
      toast.error("Informe um percentual entre -99 e 1000.");
      return;
    }
    edit(rows.map((r) => ({ ...r, months: r.months.map((v) => Math.max(0, Math.round(v * (1 + n / 100)))) })));
    setPct("");
  }

  function addRow() {
    if (!newCat) return;
    const costCenterId = newCc || null;
    if (rows.some((r) => r.categoryId === newCat && r.costCenterId === costCenterId)) {
      toast.error("Essa categoria já está na grade.");
      return;
    }
    edit([...rows, { categoryId: newCat, costCenterId, months: zero() }]);
    setNewCat("");
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    try {
      const r = await importBudgetXlsx(f, cats, costCenters);
      edit(r.rows);
      if (r.problems.length) toast.warning(`${r.problems.length} aviso(s): ${r.problems.slice(0, 2).join(" ")}`);
      else toast.success(`${r.rows.length} linha(s) lida(s). Confira e salve.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível ler a planilha.");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  const groups = (["INCOME", "EXPENSE"] as const).map((kind) => ({
    kind,
    title: kind === "INCOME" ? "Entradas" : "Saídas",
    rows: rows.filter((r) => catById.get(r.categoryId)?.kind === kind),
  }));
  const ccName = (id: string | null) => costCenters.find((c) => c.id === id)?.name;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <IconButton icon={Download} label="Baixar planilha (Entradas e Saídas)" variant="outline" onClick={() => void exportBudgetXlsx(`orcamento-${grid.budget.year}`, rows, cats, costCenters)} />
        {canEdit && (
          <>
            <input ref={fileInput} type="file" accept=".xlsx" className="sr-only" aria-label="Planilha do orçamento" onChange={(e) => void onFile(e.target.files?.[0])} />
            <IconButton icon={Upload} label="Importar planilha" variant="outline" onClick={() => fileInput.current?.click()} />
            <IconButton icon={History} label={`Copiar o realizado de ${grid.budget.year - 1}`} variant="outline" onClick={() => void copyPrevious()} />
            <Popover>
              <PopoverTrigger asChild>
                <span>
                  <IconButton icon={Percent} label="Ajustar tudo por %" variant="outline" />
                </span>
              </PopoverTrigger>
              <PopoverContent className="w-64 space-y-2">
                <p className="text-sm">Aumentar ou reduzir todos os valores. Ex.: 5 aumenta 5%; -10 reduz 10%.</p>
                <Input value={pct} onChange={(e) => setPct(e.target.value)} inputMode="decimal" placeholder="Percentual" aria-label="Percentual" />
                <Button size="sm" onClick={adjust} disabled={!pct}>
                  Aplicar
                </Button>
              </PopoverContent>
            </Popover>
            <Button className="ml-auto gap-2" size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
              <Save className="h-4 w-4" aria-hidden="true" />
              Salvar
            </Button>
          </>
        )}
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-72">
            <CategorySelect value={newCat} onChange={setNewCat} placeholder="Adicionar categoria" />
          </div>
          <div className="w-full sm:w-52">
            <Select value={newCc || NONE} onValueChange={(v) => setNewCc(v === NONE ? "" : v)}>
              <SelectTrigger aria-label="Centro de custo da linha">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Sem centro de custo</SelectItem>
                {costCenters.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <IconButton icon={Plus} label="Adicionar à grade" variant="outline" disabled={!newCat} onClick={addRow} />
        </div>
      )}

      {groups.map((g) => (
        <div key={g.kind} className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="sticky left-0 z-10 bg-muted/50 px-3 py-2 text-left font-medium">{g.title}</th>
                {MONTH_SHORT.map((m) => (
                  <th key={m} className="px-1 py-2 text-right font-medium capitalize">
                    {m}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-medium">Total</th>
                {canEdit && <th className="w-20" />}
              </tr>
            </thead>
            <tbody>
              {g.rows.length === 0 && (
                <tr>
                  <td colSpan={15} className="px-3 py-4 text-center text-xs text-muted-foreground">
                    Nenhuma linha. Adicione uma categoria acima.
                  </td>
                </tr>
              )}
              {g.rows.map((r) => {
                const k = rowKey(r);
                return (
                  <tr key={k} className="border-t">
                    <td className="sticky left-0 z-10 max-w-[240px] truncate bg-background px-3 py-1.5" title={catById.get(r.categoryId)?.path}>
                      {catById.get(r.categoryId)?.path ?? "Categoria"}
                      {r.costCenterId && <span className="block text-xs text-muted-foreground">{ccName(r.costCenterId)}</span>}
                    </td>
                    {r.months.map((v, i) => (
                      <td key={i} className="px-0.5 py-1">
                        {canEdit ? (
                          <MoneyInput value={v || null} onChange={(c) => setCell(k, i, c)} aria-label={`${MONTH_SHORT[i]}`} className="h-8 w-[88px] px-1.5 text-right text-xs" placeholder="0,00" />
                        ) : (
                          <span className="block px-1.5 text-right text-xs tabular-nums">{formatCents(v, { symbol: false })}</span>
                        )}
                      </td>
                    ))}
                    <td className="px-3 py-1.5 text-right font-medium tabular-nums">{formatCents(sum(r.months), { symbol: false })}</td>
                    {canEdit && (
                      <td className="whitespace-nowrap px-1">
                        <IconButton icon={Repeat} label="Repetir janeiro nos 12 meses" onClick={() => edit(rows.map((x) => (rowKey(x) === k ? { ...x, months: Array<number>(12).fill(x.months[0]) } : x)))} />
                        <IconButton icon={Trash2} label="Tirar da grade" onClick={() => edit(rows.filter((x) => rowKey(x) !== k))} />
                      </td>
                    )}
                  </tr>
                );
              })}
              <tr className="border-t bg-muted/30 font-semibold">
                <td className="sticky left-0 bg-muted/30 px-3 py-2">Total</td>
                {Array.from({ length: 12 }, (_, i) => (
                  <td key={i} className="px-1.5 py-2 text-right text-xs tabular-nums">
                    {formatCents(g.rows.reduce((a, r) => a + r.months[i], 0), { symbol: false })}
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums">{formatCents(g.rows.reduce((a, r) => a + sum(r.months), 0))}</td>
                {canEdit && <td />}
              </tr>
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
