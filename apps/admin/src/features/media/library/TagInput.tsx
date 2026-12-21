import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { libraryApi, libraryKeys } from "./api";
import { addTagNames, cleanTagName, MAX_TAGS, tagKey } from "./library-rules";

/** Sugestões mostradas abaixo do campo. */
const MAX_SUGGESTIONS = 8;

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export interface TagInputProps {
  /** Vem do `FormRow` (rótulo ligado ao campo de texto). */
  id?: string;
  value: string[];
  onChange: (names: string[]) => void;
  disabled?: boolean;
}

/**
 * Etiquetas em fichas: sugere as existentes (`GET /tags?q=`) e cria ao digitar (Enter, vírgula ou ao
 * sair dele). Até 20, cada uma com até 60 caracteres; maiúscula e acento não repetem etiqueta.
 */
export function TagInput({ id, value, onChange, disabled }: TagInputProps) {
  const [text, setText] = useState("");
  const q = useDebounced(cleanTagName(text));
  const full = value.length >= MAX_TAGS;
  const found = useQuery({
    queryKey: [...libraryKeys.tags, q],
    queryFn: () => libraryApi.tags(q),
    enabled: q.length > 0 && !full && !disabled,
    staleTime: 30_000,
  });
  const chosen = new Set(value.map(tagKey));
  const suggestions = q && cleanTagName(text) ? (found.data ?? []).filter((t) => !chosen.has(tagKey(t.name))).slice(0, MAX_SUGGESTIONS) : [];

  const add = (raw: string[]) => {
    const next = addTagNames(value, raw);
    if (next.length !== value.length) onChange(next);
  };
  const commit = () => {
    if (cleanTagName(text)) add([text]);
    setText("");
  };
  const type = (next: string) => {
    if (!next.includes(",")) return setText(next);
    const parts = next.split(",");
    setText(parts.pop() ?? "");
    add(parts);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && cleanTagName(text)) {
      e.preventDefault();
      commit();
    } else if (e.key === "Backspace" && text === "" && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div
      className="space-y-2"
      // Ao sair do componente (não ao ir do campo para uma sugestão), o texto digitado vira etiqueta.
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit();
      }}
    >
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
        {value.map((name) => (
          <Badge key={name} variant="secondary" className="gap-1 pr-1 font-normal">
            {name}
            <button
              type="button"
              aria-label={`Tirar ${name}`}
              disabled={disabled}
              onClick={() => onChange(value.filter((n) => n !== name))}
              className="rounded-sm p-0.5 hover:bg-muted-foreground/20"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </Badge>
        ))}
        <input
          id={id}
          value={text}
          disabled={disabled || full}
          onChange={(e) => type(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={full ? `Até ${MAX_TAGS} etiquetas` : "Digite e tecle Enter"}
          className="h-7 min-w-[8rem] flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Etiquetas sugeridas">
          {suggestions.map((t) => (
            <Button
              key={t.id}
              type="button"
              variant="outline"
              size="sm"
              className="h-7 rounded-full px-2.5 text-xs font-normal"
              // Sem tirar o foco do campo: o texto digitado não vira etiqueta antes da sugestão.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                add([t.name]);
                setText("");
              }}
            >
              {t.name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
