import { CalendarOff, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DateField, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { BlockItem } from "./types";

/** Lista e cadastro de bloqueios de data (indisponibilidade). */
export function BlocksEditor({
  blocks,
  onAdd,
  onRemove,
}: {
  blocks: BlockItem[];
  onAdd: (b: { from: string; to: string; reason: string | null }) => Promise<unknown>;
  onRemove: (id: string) => Promise<unknown>;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!from) return toast.error("Informe a data inicial.");
    setBusy(true);
    try {
      await onAdd({ from, to: to || from, reason: reason.trim() || null });
      setFrom("");
      setTo("");
      setReason("");
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {blocks.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma data bloqueada.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {blocks.map((b) => (
            <li key={b.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <CalendarOff className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p>{b.from === b.to ? formatDate(b.from) : `${formatDate(b.from)} a ${formatDate(b.to)}`}</p>
                {b.reason && <p className="truncate text-xs text-muted-foreground">{b.reason}</p>}
              </div>
              <IconButton
                icon={Trash2}
                label="Remover bloqueio"
                onClick={() => onRemove(b.id).catch((e) => toast.error(getApiErrorMessage(e)))}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          De
          <DateField value={from} onChange={setFrom} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          Até
          <DateField value={to} onChange={setTo} min={from || undefined} />
        </label>
        <Input
          className="sm:col-span-2"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={255}
          placeholder="Motivo (opcional)"
          aria-label="Motivo"
        />
      </div>
      <Button type="button" variant="outline" size="sm" onClick={add} disabled={busy}>
        <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Bloquear data
      </Button>
    </div>
  );
}
