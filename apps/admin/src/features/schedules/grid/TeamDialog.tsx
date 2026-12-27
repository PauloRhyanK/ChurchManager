import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getApiErrorMessage } from "@/lib/api";
import { opsApi } from "../shared/ops-api";
import type { TeamApplyResult } from "../shared/ops-types";
import { SCHEDULES_KEY } from "../shared/labels";

const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

/** "Escalar o time inteiro" num evento do ministério. */
export function TeamDialog({
  open,
  onOpenChange,
  ministryId,
  events,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ministryId: string;
  events: { id: string; name: string; date: string; time: string; scheduleId: string | null }[];
  onDone: () => void;
}) {
  const teams = useQuery({ queryKey: [...SCHEDULES_KEY, "teams", ministryId], queryFn: () => opsApi.teams(ministryId), enabled: open });
  const withSchedule = events.filter((e) => e.scheduleId);
  const [teamId, setTeamId] = useState("");
  const [eventId, setEventId] = useState("");
  const [result, setResult] = useState<TeamApplyResult | null>(null);

  useEffect(() => {
    if (open) {
      setResult(null);
      setEventId((cur) => cur || withSchedule[0]?.id || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const apply = useMutation({
    mutationFn: () => opsApi.applyTeam(teamId, eventId),
    onSuccess: (r) => {
      setResult(r);
      if (r.added.length) toast.success(`${r.added.length} pessoa(s) escalada(s).`);
      onDone();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" aria-hidden="true" />
            Escalar um time
          </DialogTitle>
          <DialogDescription>Cada pessoa entra na vaga da função cadastrada no time. Quem não couber aparece na lista abaixo.</DialogDescription>
        </DialogHeader>
        {teams.data && teams.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Este ministério ainda não tem times. Crie um em Escalas → Times.</p>
        ) : (
          <div className="space-y-3">
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger aria-label="Time">
                <SelectValue placeholder="Escolha o time" />
              </SelectTrigger>
              <SelectContent>
                {(teams.data ?? []).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name} ({t.members.length})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={eventId} onValueChange={setEventId}>
              <SelectTrigger aria-label="Evento">
                <SelectValue placeholder="Escolha o evento" />
              </SelectTrigger>
              <SelectContent>
                {withSchedule.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {br(e.date)} {e.time} · {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {result && (
          <div className="space-y-2 text-sm">
            {result.added.length > 0 && <p className="text-emerald-700">Escalados: {result.added.map((a) => `${a.name} (${a.roleName})`).join(", ")}.</p>}
            {result.skipped.length > 0 && (
              <p className="rounded bg-amber-50 p-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                Não couberam: {result.skipped.map((s) => `${s.name} — ${s.reason}`).join("; ")}.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Fechar
          </Button>
          <Button onClick={() => apply.mutate()} disabled={!teamId || !eventId || apply.isPending}>
            {apply.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Escalar time
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
