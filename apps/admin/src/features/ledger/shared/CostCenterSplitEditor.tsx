import { Plus, Split, Trash2, Wand2 } from "lucide-react";
import { IconButton, MoneyInput } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCents } from "@/lib/format";
import { useLedgerLookups } from "./hooks";
import { evenSplit, splitSum } from "./split-utils";
import type { SplitRow } from "./types";

export interface CostCenterSplitEditorProps {
  value: SplitRow[];
  onChange: (rows: SplitRow[]) => void;
  /** Valor do lançamento, em centavos: a soma do rateio precisa bater com ele. */
  totalCents: number | null;
  disabled?: boolean;
}

/**
 * Rateio por centro de custo: valor em R$ ou percentual por linha. Digitar o percentual converte
 * para centavos; "Completar" joga a sobra de arredondamento na última linha.
 */
export function CostCenterSplitEditor({ value, onChange, totalCents, disabled }: CostCenterSplitEditorProps) {
  const { data } = useLedgerLookups();
  const centers = data?.costCenters ?? [];
  const total = totalCents ?? 0;
  const diff = total - splitSum(value);

  function setRow(i: number, patch: Partial<SplitRow>) {
    onChange(value.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function setPercent(i: number, text: string) {
    const pct = Number(text.replace(",", "."));
    if (!Number.isFinite(pct)) return;
    setRow(i, { amountCents: Math.round((total * Math.min(100, Math.max(0, pct))) / 100) });
  }

  function complete() {
    if (!value.length) return;
    const last = value.length - 1;
    onChange(value.map((r, i) => (i === last ? { ...r, amountCents: Math.max(0, (r.amountCents ?? 0) + diff) } : r)));
  }

  function divideEvenly() {
    if (!value.length || !total) return;
    const parts = evenSplit(total, value.length);
    onChange(value.map((r, i) => ({ ...r, amountCents: parts[i] })));
  }

  function add() {
    onChange([...value, { costCenterId: "", amountCents: diff > 0 ? diff : null }]);
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Split className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Rateio por centro de custo
        </span>
        <div className="flex gap-1">
          {value.length > 1 && !disabled && (
            <IconButton icon={Wand2} label="Dividir igualmente" onClick={divideEvenly} />
          )}
          {!disabled && (
            <Button type="button" variant="outline" size="sm" className="gap-1" onClick={add} disabled={centers.length === 0}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Centro
            </Button>
          )}
        </div>
      </div>
      {value.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {centers.length === 0 ? "Cadastre centros de custo em Configurações para ratear." : "Sem rateio: o valor não é dividido entre centros de custo."}
        </p>
      )}
      {value.map((row, i) => {
        const pct = total > 0 && row.amountCents != null ? Math.round((row.amountCents / total) * 10000) / 100 : "";
        return (
          <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_9rem_5rem_auto]">
            <Select value={row.costCenterId} onValueChange={(v) => setRow(i, { costCenterId: v })} disabled={disabled}>
              <SelectTrigger aria-label="Centro de custo">
                <SelectValue placeholder="Centro de custo" />
              </SelectTrigger>
              <SelectContent>
                {centers
                  .filter((c) => c.id === row.costCenterId || !value.some((r) => r.costCenterId === c.id))
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <div className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:contents">
              <MoneyInput value={row.amountCents} onChange={(c) => setRow(i, { amountCents: c })} disabled={disabled} aria-label="Valor do rateio" />
              <div className="relative w-20 shrink-0">
                <Input
                  inputMode="decimal"
                  aria-label="Percentual"
                  value={pct === "" ? "" : String(pct).replace(".", ",")}
                  onChange={(e) => setPercent(i, e.target.value)}
                  disabled={disabled || !total}
                  className="pr-6 text-right"
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
              </div>
              {!disabled && <IconButton icon={Trash2} label="Remover linha" onClick={() => onChange(value.filter((_, idx) => idx !== i))} />}
            </div>
          </div>
        );
      })}
      {value.length > 0 && (
        <div className="flex items-center justify-between text-xs">
          <span className={diff === 0 ? "text-emerald-700" : "text-destructive"}>
            {diff === 0 ? "Rateio completo." : diff > 0 ? `Faltam ${formatCents(diff)}.` : `Passou ${formatCents(-diff)}.`}
          </span>
          {diff !== 0 && !disabled && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={complete}>
              Completar na última linha
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
