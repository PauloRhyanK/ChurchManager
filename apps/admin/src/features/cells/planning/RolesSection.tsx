import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Repeat, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { SelectField } from "@/features/members/shared/SelectField";
import { getApiErrorMessage } from "@/lib/api";
import { cellsApi } from "../shared/cells-api";
import { cellKeys, type RoleKey } from "../shared/types";

/** Papéis da célula (louvor, recepção, dinâmica, presença, eventos), uma pessoa por função, com rodízio. */
export function RolesSection({ cellId, canEdit }: { cellId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cellKeys.roles(cellId), queryFn: () => cellsApi.roles(cellId) });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [rotate, setRotate] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    setDraft(Object.fromEntries(q.data.items.map((i) => [i.role, i.memberId ?? ""])));
    setRotate(q.data.rotate);
  }, [q.data]);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: cellKeys.roles(cellId) });
    void qc.invalidateQueries({ queryKey: cellKeys.detail(cellId) });
  };
  const save = useMutation({
    mutationFn: () =>
      cellsApi.putRoles(
        cellId,
        (q.data?.items ?? []).map((i) => ({ role: i.role as RoleKey, memberId: draft[i.role] || null })),
        rotate,
      ),
    onSuccess: () => {
      refresh();
      toast.success("Papéis salvos.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const rotateNow = useMutation({
    mutationFn: () => cellsApi.rotateRoles(cellId),
    onSuccess: () => {
      refresh();
      toast.success("Papéis passaram para a próxima pessoa.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-48 w-full" />;
  const options = (q.data?.roster ?? []).map((r) => ({ value: r.memberId, label: r.name }));
  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        Quem cuida de cada parte da reunião. Com o rodízio ligado, cada reunião lançada passa as funções para a próxima pessoa da lista.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {q.data?.items.map((i) => (
          <li key={i.role} className="space-y-1.5">
            <Label htmlFor={`role-${i.role}`}>{i.label}</Label>
            <SelectField
              id={`role-${i.role}`}
              value={draft[i.role] ?? ""}
              onChange={(v) => setDraft((d) => ({ ...d, [i.role]: v }))}
              options={options}
              emptyLabel="Ninguém"
              placeholder="Escolher"
              disabled={!canEdit}
            />
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2">
            <Switch id="rotate" checked={rotate} onCheckedChange={setRotate} />
            <Label htmlFor="rotate">Rodízio a cada reunião</Label>
          </span>
          <Button className="gap-2" onClick={() => save.mutate()} disabled={save.isPending}>
            <Save className="h-4 w-4" aria-hidden="true" /> Salvar papéis
          </Button>
          <IconButton icon={Repeat} label="Passar as funções para a próxima pessoa agora" variant="outline" size="icon" onClick={() => rotateNow.mutate()} disabled={rotateNow.isPending} />
        </div>
      )}
    </div>
  );
}
