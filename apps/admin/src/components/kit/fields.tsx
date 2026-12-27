import { forwardRef, type ChangeEvent, type InputHTMLAttributes } from "react";
import { Input } from "@/components/ui/input";
import { formatCents, formatCpf, formatPhone, onlyDigits } from "@/lib/format";
import { cn } from "@/lib/utils";

type BaseInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "defaultValue" | "type">;

export interface MoneyInputProps extends BaseInputProps {
  /** Valor em centavos inteiros; `null` = vazio. */
  value: number | null | undefined;
  onChange: (cents: number | null) => void;
  /** Aceita valor negativo (tecla "-" alterna o sinal). Padrão: não. */
  allowNegative?: boolean;
  /** Célula de tabela: sem o "R$" e com margem mínima, para o valor caber inteiro. */
  compact?: boolean;
}

/**
 * Valor em reais digitado como no caixa eletrônico: cada dígito entra pela direita
 * ("1", "12", "123" → R$ 0,01, R$ 0,12, R$ 1,23). Guarda centavos inteiros.
 */
export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(
  ({ value, onChange, allowNegative, compact, className, ...props }, ref) => {
    const text = value == null ? "" : formatCents(Math.abs(value), { symbol: false });
    const negative = (value ?? 0) < 0;

    function handleChange(e: ChangeEvent<HTMLInputElement>) {
      const raw = e.target.value;
      const digits = onlyDigits(raw)
        .replace(/^0+(?=\d)/, "")
        .slice(0, 13);
      if (!digits) {
        onChange(null);
        return;
      }
      const cents = Number(digits);
      // O texto exibido nunca tem "-": se apareceu um, a pessoa digitou e o sinal alterna.
      const isNegative = allowNegative ? (raw.includes("-") ? !negative : negative) : false;
      onChange(isNegative ? -cents : cents);
    }

    return (
      <div className={cn("relative", className)}>
        {!compact && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            {negative ? "−R$" : "R$"}
          </span>
        )}
        <Input
          ref={ref}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="0,00"
          value={text}
          onChange={handleChange}
          className={cn("text-right tabular-nums", compact ? "h-8 px-1.5 text-xs md:text-xs" : negative ? "pl-12" : "pl-10")}
          {...props}
        />
      </div>
    );
  },
);
MoneyInput.displayName = "MoneyInput";

export interface DateFieldProps extends BaseInputProps {
  /** "YYYY-MM-DD" ou "" (vazio). */
  value: string | null | undefined;
  onChange: (value: string) => void;
  /** "YYYY-MM-DD". */
  min?: string;
  /** "YYYY-MM-DD". */
  max?: string;
}

/** Data com o seletor nativo do navegador (no celular abre o calendário do sistema). */
export const DateField = forwardRef<HTMLInputElement, DateFieldProps>(
  ({ value, onChange, className, ...props }, ref) => (
    <Input
      ref={ref}
      type="date"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      className={cn("w-full sm:w-44", className)}
      {...props}
    />
  ),
);
DateField.displayName = "DateField";

export interface MaskedDigitsProps extends BaseInputProps {
  /** Só os dígitos (ex.: "12345678909"); a máscara é só de exibição. */
  value: string | null | undefined;
  onChange: (digits: string) => void;
}

/** CPF com máscara 000.000.000-00. Guarda só os dígitos. Valide com `isValidCpf` de `@/lib/format`. */
export const CpfField = forwardRef<HTMLInputElement, MaskedDigitsProps>(({ value, onChange, ...props }, ref) => (
  <Input
    ref={ref}
    type="text"
    inputMode="numeric"
    autoComplete="off"
    placeholder="000.000.000-00"
    maxLength={14}
    value={formatCpf(value)}
    onChange={(e) => onChange(onlyDigits(e.target.value).slice(0, 11))}
    {...props}
  />
));
CpfField.displayName = "CpfField";

/** Telefone/WhatsApp com DDD: (00) 00000-0000 ou (00) 0000-0000. Guarda só os dígitos. */
export const PhoneField = forwardRef<HTMLInputElement, MaskedDigitsProps>(({ value, onChange, ...props }, ref) => (
  <Input
    ref={ref}
    type="tel"
    inputMode="tel"
    autoComplete="tel-national"
    placeholder="(00) 00000-0000"
    maxLength={15}
    value={formatPhone(value)}
    onChange={(e) => onChange(onlyDigits(e.target.value).slice(0, 11))}
    {...props}
  />
));
PhoneField.displayName = "PhoneField";
