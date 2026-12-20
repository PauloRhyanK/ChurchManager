import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useLedgerLookups } from "./hooks";
import { ACCOUNT_KIND_LABELS } from "./labels";

export interface AccountSelectProps {
  /** Id da conta ou "" (vazio). */
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  /** Tira uma conta da lista (ex.: a de origem numa transferência). */
  excludeId?: string;
  disabled?: boolean;
  className?: string;
  /** Mostra a opção "Todas" (valor "") — para filtros. */
  allLabel?: string;
}

const ALL = "__all__";

/** Seletor de conta ou caixa (só as ativas, vindas de `GET /lookups`). */
export function AccountSelect({ value, onChange, placeholder = "Escolha a conta", excludeId, disabled, className, allLabel }: AccountSelectProps) {
  const { data } = useLedgerLookups();
  const accounts = (data?.accounts ?? []).filter((a) => a.id !== excludeId);
  return (
    <Select value={value || (allLabel ? ALL : "")} onValueChange={(v) => onChange(v === ALL ? "" : v)} disabled={disabled}>
      <SelectTrigger className={cn("w-full", className)} aria-label={placeholder}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {accounts.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name} <span className="text-xs text-muted-foreground">· {ACCOUNT_KIND_LABELS[a.kind]}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
