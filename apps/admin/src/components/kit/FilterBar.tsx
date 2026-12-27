import { Calendar, FilterX, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDate, monthRange, type DateRange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DateField } from "./fields";
import { IconButton } from "./IconButton";

/** Valor de "todos" nos selects (o Radix não aceita valor vazio). */
const ALL = "__all__";

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterSelectConfig {
  /** Nome do filtro (o mesmo da URL). */
  key: string;
  /** Rótulo do leitor de tela e do celular. */
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  /** Texto da opção "todos". Padrão: `Todos — {label}`. Use `false` para não ter. */
  allLabel?: string | false;
  className?: string;
}

export interface FilterBarProps {
  /** Busca com espera (debounce): `onChange` só dispara depois que a pessoa para de digitar. */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    /** Padrão: 300 ms. */
    delayMs?: number;
  };
  selects?: FilterSelectConfig[];
  period?: PeriodFilterProps;
  /** Botões à direita (ex.: exportar). */
  actions?: ReactNode;
  /** Mostra o botão "Limpar filtros" quando há filtro ativo. */
  onClear?: () => void;
  hasActiveFilters?: boolean;
  /** Filtros extras, no mesmo bloco dos selects. */
  children?: ReactNode;
  className?: string;
}

/**
 * Barra de filtros acima de tabelas e relatórios. No celular a busca fica sempre à vista
 * e os demais filtros abrem pelo botão de ajustes.
 */
export function FilterBar({
  search,
  selects = [],
  period,
  actions,
  onClear,
  hasActiveFilters,
  children,
  className,
}: FilterBarProps) {
  const [open, setOpen] = useState(false);
  const hasExtra = selects.length > 0 || Boolean(period) || Boolean(children);
  const activeCount =
    selects.filter((s) => s.value !== "").length + (period && (period.value.from || period.value.to) ? 1 : 0);

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {search && <DebouncedSearch {...search} />}
      {hasExtra && (
        <IconButton
          icon={SlidersHorizontal}
          label={open ? "Esconder filtros" : `Filtros${activeCount ? ` (${activeCount})` : ""}`}
          variant={activeCount ? "secondary" : "outline"}
          className="sm:hidden"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        />
      )}
      {hasExtra && (
        <div className={cn("w-full flex-wrap items-center gap-2 sm:flex sm:w-auto", open ? "flex" : "hidden")}>
          {period && <PeriodFilter {...period} />}
          {selects.map((select) => (
            <Select
              key={select.key}
              value={select.value === "" ? ALL : select.value}
              onValueChange={(v) => select.onChange(v === ALL ? "" : v)}
            >
              <SelectTrigger
                className={cn("h-10 w-full sm:w-auto sm:min-w-[10rem]", select.className)}
                aria-label={select.label}
              >
                <SelectValue placeholder={select.label} />
              </SelectTrigger>
              <SelectContent>
                {select.allLabel !== false && (
                  <SelectItem value={ALL}>{select.allLabel ?? `Todos — ${select.label}`}</SelectItem>
                )}
                {select.options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
          {children}
        </div>
      )}
      {onClear && hasActiveFilters && <IconButton icon={FilterX} label="Limpar filtros" onClick={onClear} />}
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

function DebouncedSearch({
  value,
  onChange,
  placeholder = "Buscar",
  delayMs = 300,
}: NonNullable<FilterBarProps["search"]>) {
  const [text, setText] = useState(value);
  const lastSent = useRef(value);

  // Valor mudou por fora (limpar filtros, voltar no navegador): a caixa acompanha.
  useEffect(() => {
    if (value !== lastSent.current) {
      lastSent.current = value;
      setText(value);
    }
  }, [value]);

  useEffect(() => {
    if (text.trim() === lastSent.current.trim()) return;
    const timer = setTimeout(() => {
      lastSent.current = text.trim();
      onChange(text.trim());
    }, delayMs);
    return () => clearTimeout(timer);
  }, [text, delayMs, onChange]);

  return (
    <div className="relative min-w-[9rem] flex-1 sm:min-w-[15rem] sm:max-w-xs">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="pl-9"
      />
    </div>
  );
}

type PeriodPreset = "current" | "previous" | "custom" | "all";

export interface PeriodFilterProps {
  value: DateRange;
  onChange: (range: DateRange) => void;
  /** Oferece "Todo o período" (sem datas). Padrão: não. */
  allowAll?: boolean;
  className?: string;
}

function presetOf(value: DateRange): PeriodPreset {
  if (!value.from && !value.to) return "all";
  const current = monthRange(0);
  if (value.from === current.from && value.to === current.to) return "current";
  const previous = monthRange(-1);
  if (value.from === previous.from && value.to === previous.to) return "previous";
  return "custom";
}

/** Período com atalhos: mês atual, mês anterior e personalizado (duas datas). */
export function PeriodFilter({ value, onChange, allowAll, className }: PeriodFilterProps) {
  const detected = presetOf(value);
  const [customOpen, setCustomOpen] = useState(detected === "custom");
  const preset: PeriodPreset = customOpen ? "custom" : detected;

  function choose(next: PeriodPreset) {
    if (next === "custom") {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    if (next === "current") onChange(monthRange(0));
    else if (next === "previous") onChange(monthRange(-1));
    else onChange({ from: "", to: "" });
  }

  const monthLabel = (offset: number) => {
    const label = formatDate(monthRange(offset).from, "month");
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  return (
    <div className={cn("flex w-full flex-wrap items-center gap-2 sm:w-auto", className)}>
      <Select value={preset} onValueChange={(v) => choose(v as PeriodPreset)}>
        <SelectTrigger className="h-10 w-full sm:w-auto sm:min-w-[11rem]" aria-label="Período">
          <Calendar className="mr-2 h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
          <span className="flex-1 text-left">
            <SelectValue />
          </span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="current">Mês atual · {monthLabel(0)}</SelectItem>
          <SelectItem value="previous">Mês anterior · {monthLabel(-1)}</SelectItem>
          <SelectItem value="custom">Personalizado</SelectItem>
          {allowAll && <SelectItem value="all">Todo o período</SelectItem>}
        </SelectContent>
      </Select>
      {preset === "custom" && (
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <DateField
            aria-label="De"
            value={value.from}
            max={value.to || undefined}
            onChange={(from) => onChange({ ...value, from })}
            className="sm:w-40"
          />
          <span className="text-sm text-muted-foreground">a</span>
          <DateField
            aria-label="Até"
            value={value.to}
            min={value.from || undefined}
            onChange={(to) => onChange({ ...value, to })}
            className="sm:w-40"
          />
        </div>
      )}
    </div>
  );
}
