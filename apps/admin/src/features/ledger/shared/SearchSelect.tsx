import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Loader2, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface SearchOption {
  id: string;
  name: string;
}

export interface SearchSelectProps {
  value: string;
  onChange: (id: string, option?: SearchOption) => void;
  /** Nome a mostrar quando o `value` não está na lista carregada (edição). */
  selectedLabel?: string | null;
  search: (q: string) => Promise<SearchOption[]>;
  queryKey: readonly unknown[];
  placeholder: string;
  emptyText?: string;
  /** Oferece "Cadastrar «texto»". Devolve a opção criada. */
  onCreate?: (name: string) => Promise<SearchOption>;
  disabled?: boolean;
  className?: string;
}

/** Seleção com busca no servidor (campo + lista). Base de `ContactSelect` e `MemberSelect`. */
export function SearchSelect({ value, onChange, selectedLabel, search, queryKey, placeholder, emptyText = "Nada encontrado.", onCreate, disabled, className }: SearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [picked, setPicked] = useState<SearchOption | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);

  const { data = [], isFetching } = useQuery({
    queryKey: [...queryKey, debounced],
    queryFn: () => search(debounced),
    enabled: open,
    staleTime: 30_000,
  });

  const label = picked && picked.id === value ? picked.name : (data.find((o) => o.id === value)?.name ?? selectedLabel ?? "");

  function choose(opt: SearchOption | null) {
    setPicked(opt);
    onChange(opt?.id ?? "", opt ?? undefined);
    setOpen(false);
  }

  const canCreate = !!onCreate && text.trim().length >= 2 && !data.some((o) => o.name.toLowerCase() === text.trim().toLowerCase());

  return (
    <div className={cn("flex gap-1", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="min-w-0 flex-1 justify-between font-normal">
            <span className={cn("truncate", !value && "text-muted-foreground")}>{value ? label || "…" : placeholder}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] min-w-64 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder="Buscar…" value={text} onValueChange={setText} />
            <CommandList>
              {isFetching && (
                <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Buscando…
                </div>
              )}
              {!isFetching && !canCreate && data.length === 0 && <CommandEmpty>{emptyText}</CommandEmpty>}
              <CommandGroup>
                {data.map((o) => (
                  <CommandItem key={o.id} value={o.id} onSelect={() => choose(o)}>
                    <Check className={cn("mr-2 h-4 w-4", o.id === value ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                    {o.name}
                  </CommandItem>
                ))}
                {canCreate && (
                  <CommandItem
                    value="__create__"
                    disabled={creating}
                    onSelect={async () => {
                      setCreating(true);
                      try {
                        choose(await onCreate!(text.trim()));
                      } finally {
                        setCreating(false);
                      }
                    }}
                  >
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Cadastrar «{text.trim()}»
                  </CommandItem>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && !disabled && (
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Limpar" onClick={() => choose(null)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
