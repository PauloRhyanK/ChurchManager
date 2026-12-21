import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, IconButton, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { MemberSelect } from "@/features/members/shared/MemberSelect";
import { getApiErrorMessage } from "@/lib/api";
import { schedulesApi } from "../shared/api";
import { opsApi } from "../shared/ops-api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { TeamItem } from "../shared/ops-types";

interface Draft {
  id: string | null;
  ministryId: string;
  name: string;
  description: string;
  members: { memberId: string; name: string; roleId: string }[];
}
const NO_ROLE = "__none__";

function TeamSheet({ draft, onClose, onSaved }: { draft: Draft | null; onClose: () => void; onSaved: () => void }) {
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const [d, setD] = useState<Draft | null>(draft);
  useEffect(() => setD(draft), [draft]);
  const roles = ministries.data?.find((m) => m.id === d?.ministryId)?.roles.filter((r) => r.active) ?? [];
  const save = useMutation({
    mutationFn: (x: Draft) => {
      const body = {
        ministryId: x.ministryId,
        name: x.name.trim(),
        description: x.description.trim() || null,
        members: x.members.map((m) => ({ memberId: m.memberId, roleId: m.roleId === NO_ROLE ? null : m.roleId })),
      };
      return x.id ? opsApi.updateTeam(x.id, body) : opsApi.createTeam(body);
    },
    onSuccess: () => {
      toast.success("Time salvo.");
      onClose();
      onSaved();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  if (!d) return null;
  return (
    <Sheet open={!!draft} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{d.id ? "Editar time" : "Novo time"}</SheetTitle>
          <SheetDescription>Pessoas com a função de cada uma. Ao escalar o time, cada um entra na vaga da própria função.</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 py-4">
          <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Nome do time" maxLength={120} aria-label="Nome do time" />
          <Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="Descrição (opcional)" maxLength={255} aria-label="Descrição" />
          <Select value={d.ministryId} onValueChange={(v) => setD({ ...d, ministryId: v, members: d.members.map((m) => ({ ...m, roleId: NO_ROLE })) })} disabled={!!d.id}>
            <SelectTrigger aria-label="Ministério">
              <SelectValue placeholder="Ministério" />
            </SelectTrigger>
            <SelectContent>
              {(ministries.data ?? []).map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="space-y-2">
            <p className="text-sm font-medium">Integrantes ({d.members.length})</p>
            {d.members.map((m, i) => (
              <div key={`${m.memberId}-${i}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
                <Select value={m.roleId} onValueChange={(v) => setD({ ...d, members: d.members.map((x, k) => (k === i ? { ...x, roleId: v } : x)) })}>
                  <SelectTrigger className="w-40" aria-label={`Função de ${m.name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ROLE}>Qualquer função</SelectItem>
                    {roles.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <IconButton icon={X} label={`Tirar ${m.name}`} onClick={() => setD({ ...d, members: d.members.filter((_, k) => k !== i) })} />
              </div>
            ))}
            <MemberSelect
              value={null}
              placeholder="Adicionar pessoa…"
              clearable={false}
              onChange={(id, member) => {
                if (id) setD({ ...d, members: [...d.members, { memberId: id, name: member?.name ?? "Pessoa", roleId: NO_ROLE }] });
              }}
            />
          </div>
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate(d)} disabled={save.isPending || !d.name.trim() || !d.ministryId || d.members.length === 0}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Salvar
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export default function TeamsPage() {
  const qc = useQueryClient();
  const canEdit = usePermissions().can("SCHEDULES", "EDIT");
  const q = useQuery({ queryKey: [...SCHEDULES_KEY, "teams", "all"], queryFn: () => opsApi.teams() });
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [del, setDel] = useState<TeamItem | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
  const edit = (t: TeamItem) =>
    setDraft({ id: t.id, ministryId: t.ministryId, name: t.name, description: t.description ?? "", members: t.members.map((m) => ({ memberId: m.memberId, name: m.name, roleId: m.roleId ?? NO_ROLE })) });

  return (
    <PageShell
      title="Times"
      icon={Users}
      back={{ to: "/escalas", label: "Escalas" }}
      description="Equipes fixas de voluntários. Na montagem da escala, use o ícone de time para escalar todos de uma vez."
      actions={
        canEdit && (
          <Button onClick={() => setDraft({ id: null, ministryId: ministries.data?.[0]?.id ?? "", name: "", description: "", members: [] })}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Novo time
          </Button>
        )
      }
    >
      {q.isLoading && <Skeleton className="h-24" />}
      {q.error && <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(q.error)} />}
      {q.data && q.data.length === 0 && <EmptyState icon={Users} title="Nenhum time ainda" description="Crie um time para escalar várias pessoas com um clique." />}
      <div className="grid gap-3 md:grid-cols-2">
        {(q.data ?? []).map((t) => (
          <Card key={t.id}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{t.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t.ministryName}
                    {t.description ? ` · ${t.description}` : ""}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex shrink-0">
                    <IconButton icon={Pencil} label="Editar time" onClick={() => edit(t)} />
                    <IconButton icon={Trash2} label="Excluir time" onClick={() => setDel(t)} />
                  </div>
                )}
              </div>
              <p className="text-sm">{t.members.map((m) => (m.roleName ? `${m.name} (${m.roleName})` : m.name)).join(", ")}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <TeamSheet draft={draft} onClose={() => setDraft(null)} onSaved={refresh} />
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title="Excluir o time?"
        description="As escalas já feitas não mudam."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (del) await opsApi.deleteTeam(del.id);
          await refresh();
        }}
      />
    </PageShell>
  );
}
