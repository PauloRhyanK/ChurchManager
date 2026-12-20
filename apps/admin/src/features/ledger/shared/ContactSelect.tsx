import { ledgerApi } from "./api";
import { SearchSelect } from "./SearchSelect";

export interface ContactSelectProps {
  value: string;
  onChange: (id: string) => void;
  /** Nome do contato já escolhido (edição), para aparecer antes da busca. */
  selectedLabel?: string | null;
  placeholder?: string;
  /** Permite cadastrar um fornecedor novo digitando o nome. Padrão: sim. */
  allowCreate?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Fornecedor, favorecido ou pagador: busca no servidor e cadastro rápido pelo nome. */
export function ContactSelect({ value, onChange, selectedLabel, placeholder = "Fornecedor ou favorecido", allowCreate = true, disabled, className }: ContactSelectProps) {
  return (
    <SearchSelect
      value={value}
      onChange={(id) => onChange(id)}
      selectedLabel={selectedLabel}
      queryKey={["ledger", "contact-search"]}
      search={async (q) => (await ledgerApi.contacts({ q, limit: 20 })).items.map((c) => ({ id: c.id, name: c.name }))}
      placeholder={placeholder}
      emptyText="Nenhum cadastro. Digite o nome para cadastrar."
      onCreate={allowCreate ? async (name) => {
        const c = await ledgerApi.createContact({ name });
        return { id: c.id, name: c.name };
      } : undefined}
      disabled={disabled}
      className={className}
    />
  );
}
