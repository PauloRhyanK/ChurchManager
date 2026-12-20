import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getApiErrorMessage } from "@/lib/api";
import { schedulesApi } from "./api";
import { SCHEDULES_KEY } from "./labels";
import type { EventMinistry } from "./types";

interface Row {
  roleId: string;
  on: boolean;
  min: number;
  max: number;
}

/** "Editar funções": quais funções entram na escala do ministério e quantas vagas (mínimo e máximo). */
export function SlotsSheet({
  eventId,
  ministryId,
  ministryName,
  current,
  inSeries,
  open,
  onClose,
}: {
  eventId: string;
  ministryId: string;
  ministryName: string;
  current: EventMinistry | null;
  inSeries: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries, enabled: open });
  const roles = (ministries.data ?? []).find((m) => m.id === ministryId)?.roles.filter((r) => r.active) ?? [];
  const [rows, setRows] = useState<Row[]>([]);
  const [series, setSeries] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSeries(false);
    setRows(
      roles.map((r) => {
        const s = current?.slots.find((x) => x.roleId === r.id);
        return { roleId: r.id, on: !!s, min: s?.min ?? 1, max: s?.max ?? 1 };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ministries.data, current]);

  const set = (id: string, patch: Partial<Row>) => setRows((p) => p.map((r) => (r.roleId === id ? { ...r, ...patch } : r)));

  const save = async () => {
    const items = rows.filter((r) => r.on).map((r) => ({ roleId: r.roleId, minVolunteers: r.min, maxVolunteers: Math.max(r.max, r.min, 1) }));
    if (!items.length) return toast.error("Mantenha ao menos uma função na escala.");
    setSaving(true);
    try {
      await schedulesApi.saveSlots(eventId, ministryId, items, series ? "series" : "this");
      toast.success("Funções da escala salvas.");
      await qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
      onClose();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Funções de {ministryName}</SheetTitle>
          <SheetDescription>Marque as funções que este evento precisa e quantas pessoas em cada uma.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-2">
          {roles.length === 0 && <p className="text-sm text-muted-foreground">Este ministério ainda não tem funções. Cadastre em "Ministérios e funções".</p>}
          {rows.map((r) => {
            const role = roles.find((x) => x.id === r.roleId)!;
            return (
              <div key={r.roleId} className="flex items-center gap-3 rounded-md border p-2">
                <Checkbox checked={r.on} onCheckedChange={(v) => set(r.roleId, { on: v === true })} aria-label={role.name} />
                <span className="min-w-0 flex-1 truncate text-sm">{role.name}</span>
                <label className="text-xs text-muted-foreground">
                  Mín.
                  <Input type="number" min={0} max={200} className="mt-0.5 h-8 w-16" value={r.min} disabled={!r.on} onChange={(e) => set(r.roleId, { min: Math.max(0, Number(e.target.value) || 0) })} />
                </label>
                <label className="text-xs text-muted-foreground">
                  Máx.
                  <Input type="number" min={1} max={200} className="mt-0.5 h-8 w-16" value={r.max} disabled={!r.on} onChange={(e) => set(r.roleId, { max: Math.max(1, Number(e.target.value) || 1) })} />
                </label>
              </div>
            );
          })}
          {inSeries && (
            <label className="flex items-center gap-2 pt-2 text-sm">
              <Checkbox checked={series} onCheckedChange={(v) => setSeries(v === true)} />
              Aplicar também aos próximos eventos da série
            </label>
          )}
        </div>
        <SheetFooter className="mt-6 gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={saving || roles.length === 0}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Salvar
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
