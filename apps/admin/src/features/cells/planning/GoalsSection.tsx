import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, Sprout, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DateField } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { MemberSelect } from "@/features/members/shared";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { cellKeys } from "../shared/types";
import { MultiplySheet } from "./MultiplySheet";

/** Submetas: data de multiplicação, meta de participantes, novo anfitrião e líderes em treinamento. */
export function GoalsSection({ cellId, canEdit, canManage }: { cellId: string; canEdit: boolean; canManage: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cellKeys.goals(cellId), queryFn: () => cellsApi.goals(cellId) });
  const [date, setDate] = useState("");
  const [goal, setGoal] = useState("");
  const [host, setHost] = useState<string | null>(null);
  const [trainees, setTrainees] = useState<{ memberId: string; name: string }[]>([]);
  const [multiplying, setMultiplying] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    setDate(q.data.multiplicationDate ?? "");
    setGoal(q.data.goalParticipants ? String(q.data.goalParticipants) : "");
    setHost(q.data.newHost?.memberId ?? null);
    setTrainees(q.data.trainees);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () =>
      cellsApi.putGoals(cellId, {
        multiplicationDate: date || null,
        goalParticipants: goal ? Math.max(1, Number(goal)) : null,
        newHostMemberId: host,
        traineeMemberIds: trainees.map((t) => t.memberId),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cellKeys.goals(cellId) });
      void qc.invalidateQueries({ queryKey: cellKeys.detail(cellId) });
      void qc.invalidateQueries({ queryKey: ["cells", "calendar"] });
      toast.success("Submetas salvas.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  if (q.isLoading || !q.data) return <Skeleton className="h-48 w-full" />;
  const g = q.data;
  const editable = canEdit && g.editable;
  const pct = g.goalParticipants ? Math.min(100, Math.round((g.participantsCount / g.goalParticipants) * 100)) : null;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="mult-date">Data de multiplicação</Label>
          <DateField id="mult-date" value={date} onChange={setDate} disabled={!editable} className="sm:w-full" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="goal">Meta de participantes</Label>
          <Input id="goal" type="number" min={1} inputMode="numeric" value={goal} onChange={(e) => setGoal(e.target.value)} disabled={!editable} />
          {pct !== null && (
            <div className="space-y-1">
              <Progress value={pct} className="h-2" aria-label="Progresso da meta" />
              <p className="text-xs text-muted-foreground">
                {g.participantsCount} de {g.goalParticipants} ({pct}%)
              </p>
            </div>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>Novo anfitrião</Label>
          <MemberSelect value={host} onChange={(id) => setHost(id)} placeholder="Quem vai receber a nova célula" disabled={!editable} />
        </div>
        <div className="space-y-1.5">
          <Label>Líderes em treinamento</Label>
          {trainees.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {trainees.map((t) => (
                <li key={t.memberId} className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-sm">
                  {t.name}
                  {editable && (
                    <button type="button" aria-label={`Tirar ${t.name}`} title="Tirar" onClick={() => setTrainees((p) => p.filter((x) => x.memberId !== t.memberId))}>
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <MemberSelect
              value={null}
              placeholder="Adicionar pessoa"
              excludeIds={trainees.map((t) => t.memberId)}
              onChange={(id, m) => id && m && setTrainees((p) => [...p, { memberId: id, name: m.name }])}
            />
          )}
        </div>
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button className="gap-2" onClick={() => save.mutate()} disabled={save.isPending}>
            <Save className="h-4 w-4" aria-hidden="true" /> Salvar submetas
          </Button>
          {canManage && (
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => (g.multiplicationDate ? setMultiplying(true) : toast.warning("Defina e salve a data de multiplicação antes de planejar a multiplicação."))}
            >
              <Sprout className="h-4 w-4" aria-hidden="true" /> Planejar multiplicação
            </Button>
          )}
        </div>
      )}
      {g.multiplicationDate && <p className="text-sm text-muted-foreground">Multiplicação prevista para {formatDate(g.multiplicationDate, "long")}.</p>}
      {multiplying && <MultiplySheet cellId={cellId} open={multiplying} onOpenChange={setMultiplying} />}
    </div>
  );
}
