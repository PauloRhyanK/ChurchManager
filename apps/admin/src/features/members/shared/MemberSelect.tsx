import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { useEffect, useState } from "react";
import { PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { lookupMembers } from "./members-api";
import type { LookupMember } from "./types";

export interface MemberSelectProps {
  /** ID da pessoa escolhida; `null` = ninguém. */
  value: string | null | undefined;
  /** Devolve o ID e os dados de lookup (nome, foto) da pessoa; `null` ao limpar. */
  onChange: (id: string | null, member?: LookupMember) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Permite limpar a escolha. Padrão: sim. */
  clearable?: boolean;
  /** Esconde pessoas já usadas (ex.: a própria ficha). */
  excludeIds?: string[];
  className?: string;
  id?: string;
}

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Escolhe uma pessoa cadastrada: busca pelo nome no `lookup` e mostra foto e nome.
 * Para os outros módulos: `<MemberSelect value={id} onChange={(id) => ...} />`.
 */
export function MemberSelect({
  value,
  onChange,
  placeholder = "Escolher pessoa",
  disabled,
  clearable = true,
  excludeIds,
  className,
  id,
}: MemberSelectProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());

  const results = useQuery({
    queryKey: ["members", "lookup", q],
    queryFn: () => lookupMembers({ q }),
    enabled: open,
    staleTime: 15_000,
  });
  const selected = useQuery({
    queryKey: ["members", "lookup", "ids", value],
    queryFn: async () => (await lookupMembers({ ids: [value as string] }))[0] ?? null,
    enabled: !!value,
    staleTime: 60_000,
  });

  const items = (results.data ?? []).filter((m) => !excludeIds?.includes(m.id));

  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="h-10 min-w-0 flex-1 justify-between gap-2 px-3 font-normal"
          >
            {value && selected.data ? (
              <span className="flex min-w-0 items-center gap-2">
                <PersonAvatar name={selected.data.fullName} photoUrl={selected.data.photoUrl} size="xs" />
                <span className="truncate">{selected.data.name}</span>
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{value ? "Carregando…" : placeholder}</span>
            )}
            <ChevronsUpDown className="h-4 w-4 flex-none opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] min-w-64 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder="Buscar pelo nome…" value={text} onValueChange={setText} />
            <CommandList>
              {results.isLoading && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Buscando…</p>}
              {results.isError && (
                <p className="px-3 py-6 text-center text-sm text-destructive">Não foi possível buscar agora.</p>
              )}
              {!results.isLoading && !results.isError && <CommandEmpty>Ninguém encontrado.</CommandEmpty>}
              {items.map((m) => (
                <CommandItem
                  key={m.id}
                  value={m.id}
                  onSelect={() => {
                    onChange(m.id, m);
                    setOpen(false);
                    setText("");
                  }}
                  className="gap-2"
                >
                  <PersonAvatar name={m.fullName} photoUrl={m.photoUrl} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  {m.id === value && <Check className="h-4 w-4" aria-hidden="true" />}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {clearable && value && !disabled && (
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10 flex-none" aria-label="Limpar escolha" onClick={() => onChange(null)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
