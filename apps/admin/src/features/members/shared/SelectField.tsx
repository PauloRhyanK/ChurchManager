import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const NONE = "__none__";

export interface SelectFieldProps {
  value: string | null | undefined;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  /** Texto da opção que limpa a escolha. Sem ele não há opção vazia. */
  emptyLabel?: string;
  disabled?: boolean;
  id?: string;
}

/** Seleção simples com opção "nenhum"; o valor vazio é `""`. */
export function SelectField({ value, onChange, options, placeholder = "Escolher", emptyLabel, disabled, id }: SelectFieldProps) {
  return (
    <Select value={value || undefined} onValueChange={(v) => onChange(v === NONE ? "" : v)} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {emptyLabel && <SelectItem value={NONE}>{emptyLabel}</SelectItem>}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
