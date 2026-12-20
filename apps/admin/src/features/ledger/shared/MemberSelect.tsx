import { lookupMembers } from "./api";
import { SearchSelect } from "./SearchSelect";

export interface MemberSelectProps {
  value: string;
  onChange: (id: string) => void;
  selectedLabel?: string | null;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Escolha de membro (ex.: dizimista) sobre `GET admin/tenants/me/members/lookup?q=`.
 * Enquanto o módulo Membros não responde, a lista fica vazia e o lançamento segue sem membro.
 * Quando existir `features/members/shared/MemberSelect`, troque este por ele.
 */
export function MemberSelect({ value, onChange, selectedLabel, placeholder = "Membro (opcional)", disabled, className }: MemberSelectProps) {
  return (
    <SearchSelect
      value={value}
      onChange={(id) => onChange(id)}
      selectedLabel={selectedLabel}
      queryKey={["ledger", "member-search"]}
      search={lookupMembers}
      placeholder={placeholder}
      emptyText="Nenhum membro encontrado."
      disabled={disabled}
      className={className}
    />
  );
}
