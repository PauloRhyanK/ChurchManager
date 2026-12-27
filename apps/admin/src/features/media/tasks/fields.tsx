import { forwardRef, type SelectHTMLAttributes } from "react";
import type { FilterOption } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { MEDIA_CHANNEL_LABELS } from "./labels";
import type { MediaChannel } from "./types";

const CHANNELS = Object.entries(MEDIA_CHANNEL_LABELS) as [MediaChannel, string][];

interface OptionSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange" | "children"> {
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  /** Texto da opção vazia. */
  emptyLabel: string;
}

/** Lista de escolha nativa, com a opção vazia. */
export const OptionSelect = forwardRef<HTMLSelectElement, OptionSelectProps>(
  ({ value, onChange, options, emptyLabel, className, ...props }, ref) => (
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
      <option value="">{emptyLabel}</option>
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
