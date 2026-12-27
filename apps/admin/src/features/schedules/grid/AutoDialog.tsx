import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, Wand2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { getApiErrorMessage } from "@/lib/api";
import { opsApi } from "../shared/ops-api";
import type { AutoPlan } from "../shared/ops-types";

const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

/** Geração automática: mostra a prévia (sem gravar), o relatório do que faltou e só então grava. */
export function AutoDialog({
  open,
  onOpenChange,
  ministryId,
  eventIds,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ministryId: string;
  eventIds: string[];
  onDone: () => void;
}) {
  const [fillToMax, setFillToMax] = useState(false);
  const [plan, setPlan] = useState<AutoPlan | null>(null);

  const preview = useMutation({
    mutationFn: () => opsApi.autoPreview({ ministryId, eventIds, fillToMax }),
    onSuccess: setPlan,
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const apply = useMutation({
    mutationFn: (p: AutoPlan) =>
      opsApi.autoApply({
        ministryId,
        eventIds,
        fillToMax,
        pairs: p.events.flatMap((e) => e.slots.flatMap((s) => s.assigned.map((a) => ({ slotId: s.slotId, memberId: a.memberId })))),
      }),
    onSuccess: (r) => {
      toast.success(`${r.created} vaga(s) preenchida(s).`);
      onOpenChange(false);
      onDone();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  useEffect(() => {
    if (open) setPlan(null);
  }, [open, fillToMax]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="h-5 w-5" aria-hidden="true" />
            Gerar escala automática
          </DialogTitle>
          <DialogDescription>
            Preenche as vagas livres respeitando função, disponibilidade, bloqueios, limite de dias por semana e uma escala por dia. Quem serviu menos nas últimas semanas entra primeiro.
            Nada é gravado antes de você conferir.
          </DialogDescription>
        </DialogHeader>

        <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
          <span>Preencher até o máximo da vaga (padrão: até o mínimo)</span>
          <Switch checked={fillToMax} onCheckedChange={setFillToMax} aria-label="Preencher até o máximo" />
        </label>

        {!plan ? (
          <Button onClick={() => preview.mutate()} disabled={preview.isPending} className="w-full">
            {preview.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Wand2 className="mr-2 h-4 w-4" aria-hidden="true" />}
            Ver prévia
          </Button>
        ) : (
          <div className="space-y-3">
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {plan.totals.assigned} a preencher
              </span>
              <span className={plan.totals.missing ? "inline-flex items-center gap-1 text-amber-700" : "text-muted-foreground"}>
                {plan.totals.missing > 0 && <AlertTriangle className="h-4 w-4" aria-hidden="true" />}
                {plan.totals.missing} sem ninguém
              </span>
            </p>
            <ul className="space-y-3">
              {plan.events.map((e) => (
                <li key={e.eventId} className="rounded-md border p-3">
                  <p className="text-sm font-medium">
                    {e.name} · {br(e.date)} {e.time}
                  </p>
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {e.slots.map((s) => (
                      <li key={s.slotId}>
                        <span className="text-muted-foreground">{s.roleName}:</span>{" "}
                        {s.assigned.length > 0 && <strong>{s.assigned.map((a) => a.name).join(", ")}</strong>}
                        {s.assigned.length === 0 && s.missing === 0 && <span className="text-muted-foreground">já completa ({s.filled})</span>}
                        {s.missing > 0 && (
                          <span className="block rounded bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                            Faltam {s.missing}. Motivos: {s.reasons.map((r) => `${r.count} ${r.label}`).join("; ") || "sem candidatos"}.
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          {plan && (
            <Button onClick={() => apply.mutate(plan)} disabled={apply.isPending || plan.totals.assigned === 0}>
              {apply.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Gravar {plan.totals.assigned} escala(s)
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
