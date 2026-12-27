import { Check, Pencil, X } from "lucide-react";
import { forwardRef, useEffect, useRef, useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { DateField, IconButton, type FilterOption } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { MEDIA_CHANNEL_LABELS } from "./labels";
import type { MediaChannel } from "./types";

const CHANNELS = Object.entries(MEDIA_CHANNEL_LABELS) as [MediaChannel, string][];

interface OptionSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange" | "children"> {
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  /** Texto da opção vazia. Sem ele, a escolha é obrigatória. */
  emptyLabel?: string;
  /** Nome do valor atual, para quando ele não está mais nas opções. */
  currentLabel?: string;
}

/** Lista de escolha nativa, com a opção vazia quando há `emptyLabel`. */
export const OptionSelect = forwardRef<HTMLSelectElement, OptionSelectProps>(
  ({ value, onChange, options, emptyLabel, currentLabel, className, ...props }, ref) => (
    <select
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        "h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
        className,
      )}
      {...props}
    >
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {/* Quem saiu da equipe, evento apagado: o valor gravado continua à vista. */}
      {value !== "" && !options.some((o) => o.value === value) && <option value={value}>{currentLabel ?? "Fora da lista"}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
);
OptionSelect.displayName = "OptionSelect";

export function ChannelsField({ value, onChange, disabled }: { value: MediaChannel[]; onChange: (channels: MediaChannel[]) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Canais" className="flex flex-wrap gap-x-4 gap-y-2">
      {CHANNELS.map(([channel, label]) => (
        <label key={channel} className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={value.includes(channel)}
            disabled={disabled}
            onCheckedChange={(on) => onChange(on === true ? [...value, channel] : value.filter((c) => c !== channel))}
          />
          {label}
        </label>
      ))}
    </div>
  );
}

/** Marca o que está em edição: ali o Esc desfaz, e o cartão (`TaskSheet`) não fecha. */
const ESCAPE_UNDOES = { "data-escape-undoes": "" };

interface DayInputProps {
  id: string;
  /** `AAAA-MM-DD` ou `null`. */
  value: string | null;
  disabled?: boolean;
  onSave: (day: string | null) => void;
}

/** Data que grava ao sair do campo (ou no Enter): digitar passa por datas pela metade. */
export function DayInput({ id, value, disabled, onSave }: DayInputProps) {
  const saved = value ?? "";
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);

  const commit = () => {
    if (draft !== saved) onSave(draft || null);
  };
  // Fechar o cartão com o campo em foco não dispara o blur.
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => latest.current(), []);

  return (
    <DateField
      id={id}
      value={draft}
      disabled={disabled}
      onChange={setDraft}
      onBlur={commit}
      {...(draft !== saved && ESCAPE_UNDOES)}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(saved);
      }}
      className="sm:w-full"
    />
  );
}

interface EditableTextProps {
  value: string;
  /** Nome do campo, para o rótulo e as dicas. */
  label: string;
  maxLength: number;
  canEdit: boolean;
  multiline?: boolean;
  /** O campo não pode ficar vazio. */
  required?: boolean;
  /** Resolve `false` se não gravou: o texto digitado continua aberto. */
  onSave: (value: string) => Promise<boolean>;
  /** Como o texto aparece fora da edição. */
  children: ReactNode;
}

/** Texto com o lápis ao lado; editando, vira campo com salvar e desfazer. */
export function EditableText({ value, label, maxLength, canEdit, multiline, required, onSave, children }: EditableTextProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (draft === null) {
    return (
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">{children}</div>
        {canEdit && <IconButton icon={Pencil} label={`Editar ${label.toLowerCase()}`} className="h-7 w-7 flex-none" onClick={() => setDraft(value)} />}
      </div>
    );
  }

  const text = draft.trim();
  async function save() {
    if ((required && !text) || saving) return;
    if (text === value) return setDraft(null);
    setSaving(true);
    const ok = await onSave(text);
    setSaving(false);
    if (ok) setDraft(null);
  }
  const field = { "aria-label": label, autoFocus: true, maxLength, value: draft, disabled: saving };
  return (
    <div
      {...ESCAPE_UNDOES}
      className="flex items-start gap-1"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setDraft(null);
        } else if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey) && e.target instanceof HTMLElement && e.target.tagName !== "BUTTON") {
          e.preventDefault();
          void save();
        }
      }}
    >
      {multiline ? (
        <Textarea {...field} rows={4} onChange={(e) => setDraft(e.target.value)} />
      ) : (
        <Input {...field} onChange={(e) => setDraft(e.target.value)} />
      )}
      <IconButton icon={Check} label="Salvar" disabled={saving || (required && !text)} onClick={() => void save()} />
      <IconButton icon={X} label="Desfazer" disabled={saving} onClick={() => setDraft(null)} />
    </div>
  );
}
