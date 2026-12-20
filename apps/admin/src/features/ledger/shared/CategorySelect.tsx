import { Fragment } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useLedgerLookups } from "./hooks";
import type { LedgerCategoryKind, LedgerCategoryNode } from "./types";

export interface CategorySelectProps {
  value: string;
  onChange: (id: string) => void;
  /** Mostra só as categorias deste tipo. Sem ele, mostra receitas e despesas. */
  kind?: LedgerCategoryKind;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Mostra a opção "Todas" (valor "") — para filtros. */
  allLabel?: string;
  /** Árvore própria (ex.: com arquivadas). Sem ela, usa `GET /lookups`. */
  tree?: LedgerCategoryNode[];
}

const ALL = "__all__";

/** Seletor de categoria em árvore de dois níveis: o grupo é a categoria mãe e as filhas ficam abaixo. */
export function CategorySelect({ value, onChange, kind, placeholder = "Escolha a categoria", disabled, className, allLabel, tree }: CategorySelectProps) {
  const { data } = useLedgerLookups();
  const nodes = (tree ?? data?.categories ?? []).filter((c) => !kind || c.kind === kind);
  return (
    <Select value={value || (allLabel ? ALL : "")} onValueChange={(v) => onChange(v === ALL ? "" : v)} disabled={disabled}>
      <SelectTrigger className={cn("w-full", className)} aria-label={placeholder}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {nodes.map((n) =>
          n.children.length === 0 ? (
            <SelectItem key={n.id} value={n.id}>
              {n.name}
            </SelectItem>
          ) : (
            <Fragment key={n.id}>
              <SelectGroup>
                <SelectLabel>{n.name}</SelectLabel>
                <SelectItem value={n.id}>{n.name} (geral)</SelectItem>
                {n.children.map((c) => (
                  <SelectItem key={c.id} value={c.id} className="pl-8">
                    {c.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </Fragment>
          ),
        )}
      </SelectContent>
    </Select>
  );
}
