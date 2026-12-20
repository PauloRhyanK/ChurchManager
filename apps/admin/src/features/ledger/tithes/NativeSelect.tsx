import { cn } from "@/lib/utils";

/** Seleção simples do navegador (boa no celular). */
export function NativeSelect({
  value,
  onChange,
  options,
  className,
  placeholder,
  disabled,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <select
      aria-label={label ?? placeholder}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={cn("h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50", className)}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}
