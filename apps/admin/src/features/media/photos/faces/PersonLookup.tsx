import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { PersonAvatar } from "@/components/kit";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { facesApi } from "./api";
import { ENROLLMENT_STATUS, faceKeys, type PersonLookupItem } from "./types";

const SEARCH_DELAY_MS = 250;

interface PersonLookupProps {
  onPick: (person: PersonLookupItem) => void;
  /** Pessoa já escolhida. */
  value?: string | null;
  /** Para cadastrar rosto: quem já tem cadastro aparece com a situação e não pode ser escolhido. */
  forEnrollment?: boolean;
}

/** Busca uma pessoa pelo nome. Menores aparecem, mas não podem ser escolhidos. */
export function PersonLookup({ onPick, value, forEnrollment }: PersonLookupProps) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const results = useQuery({ queryKey: [...faceKeys.lookup, q], queryFn: () => facesApi.lookup(q), staleTime: 15_000 });

  return (
    <Command shouldFilter={false}>
      <CommandInput placeholder="Buscar pelo nome…" value={text} onValueChange={setText} />
      <CommandList>
        {results.isPending && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Buscando…</p>}
        {results.isError && <p className="px-3 py-6 text-center text-sm text-destructive">Não foi possível buscar agora.</p>}
        {results.isSuccess && <CommandEmpty>Ninguém encontrado.</CommandEmpty>}
        {(results.data ?? []).map((person) => {
          const enrolled = forEnrollment && person.enrollmentStatus ? ENROLLMENT_STATUS[person.enrollmentStatus].label : null;
          const note = person.isMinor ? "Menor de 18" : enrolled;
          return (
            <CommandItem key={person.id} value={person.id} disabled={note !== null} onSelect={() => onPick(person)} className="gap-2">
              <PersonAvatar name={person.name} photoUrl={person.photoUrl} size="sm" />
              <span className="min-w-0 flex-1 truncate">{person.name}</span>
              {note && <span className="text-xs text-muted-foreground">{note}</span>}
              {person.id === value && <Check className="h-4 w-4" aria-hidden="true" />}
            </CommandItem>
          );
        })}
      </CommandList>
    </Command>
  );
}
