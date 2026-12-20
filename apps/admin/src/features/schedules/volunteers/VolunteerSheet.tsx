import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { MemberSelect } from "@/features/members/shared";
import { getApiErrorMessage } from "@/lib/api";
import { AvailabilityGrid } from "../shared/AvailabilityGrid";
import { BlocksEditor } from "../shared/BlocksEditor";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { AvailabilityCell, RoleStatus, VolunteerDetail } from "../shared/types";

interface RoleDraft {
  roleId: string;
  priority: number;
  status: RoleStatus;
}

/** Ficha do voluntário: pessoa, funções (com prioridade e validação), disponibilidade e bloqueios. */
export function VolunteerSheet({ memberId, open, onClose }: { memberId: string | null; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [person, setPerson] = useState<string | null>(memberId);
  const [roles, setRoles] = useState<RoleDraft[]>([]);
  const [availability, setAvailability] = useState<AvailabilityCell[]>([]);
  const [pick, setPick] = useState("");
  const [saving, setSaving] = useState(false);

  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries, enabled: open });
  const detail = useQuery({
    queryKey: [...SCHEDULES_KEY, "volunteer", person],
    queryFn: () => schedulesApi.volunteer(person as string),
    enabled: open && !!person && !!memberId,
  });

  useEffect(() => {
    if (!open) return;
    setPerson(memberId);
    setPick("");
    if (!memberId) {
      setRoles([]);
      setAvailability([]);
    }
  }, [open, memberId]);

  useEffect(() => {
    const d = detail.data;
    if (d && memberId) {
      setRoles(d.roles.map((r) => ({ roleId: r.roleId, priority: r.priority, status: r.status })));
      setAvailability(d.availability);
    }
  }, [detail.data, memberId]);

  const allRoles = useMemo(
    () => (ministries.data ?? []).flatMap((m) => m.roles.filter((r) => r.active).map((r) => ({ ...r, ministryName: m.name }))),
    [ministries.data],
  );
  const roleName = (id: string) => allRoles.find((r) => r.id === id);
  const available = allRoles.filter((r) => !roles.some((x) => x.roleId === r.id));

  const refresh = () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY });

  const save = async () => {
    if (!person) return toast.error("Escolha a pessoa.");
    if (!roles.length) return toast.error("O voluntário precisa de ao menos uma função.");
    setSaving(true);
    try {
      await schedulesApi.saveVolunteer(person, {
        roles: roles.map((r) => ({ roleId: r.roleId, priority: r.priority, status: r.status })),
        availability: availability.map((a) => ({ weekday: a.weekday, period: a.period })),
      });
      toast.success("Voluntário salvo.");
      await refresh();
      onClose();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const blocks = detail.data?.blocks ?? [];
  const isNew = !memberId;

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{isNew ? "Novo voluntário" : (detail.data?.name ?? "Voluntário")}</SheetTitle>
          <SheetDescription>Funções que exerce, quando pode servir e datas bloqueadas.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-6">
          {isNew && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Pessoa</h3>
              <MemberSelect value={person} onChange={(id) => setPerson(id)} clearable={false} placeholder="Buscar pela ficha de Pessoas" />
            </section>
          )}

          <section className="space-y-2">
            <h3 className="text-sm font-medium">Funções</h3>
            {roles.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma função ainda.</p>}
            <ul className="space-y-2">
              {roles.map((r) => {
                const info = roleName(r.roleId);
                return (
                  <li key={r.roleId} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{info?.name ?? "Função"}</p>
                      <p className="truncate text-xs text-muted-foreground">{info?.ministryName}</p>
                    </div>
                    <Select
                      value={String(r.priority)}
                      onValueChange={(v) => setRoles((prev) => prev.map((x) => (x.roleId === r.roleId ? { ...x, priority: Number(v) } : x)))}
                    >
                      <SelectTrigger className="h-8 w-24" aria-label="Prioridade">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[1, 2, 3, 4, 5, 6].map((p) => (
                          <SelectItem key={p} value={String(p)}>
                            P{p}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={r.status}
                      onValueChange={(v) => setRoles((prev) => prev.map((x) => (x.roleId === r.roleId ? { ...x, status: v as RoleStatus } : x)))}
                    >
                      <SelectTrigger className="h-8 w-32" aria-label="Validação">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="VALIDATED">Validada</SelectItem>
                        <SelectItem value="PENDING_VALIDATION">Em validação</SelectItem>
                      </SelectContent>
                    </Select>
                    <IconButton icon={X} label="Tirar função" onClick={() => setRoles((prev) => prev.filter((x) => x.roleId !== r.roleId))} />
                  </li>
                );
              })}
            </ul>
            <div className="flex gap-2">
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger aria-label="Adicionar função" className="flex-1">
                  <SelectValue placeholder="Adicionar função" />
                </SelectTrigger>
                <SelectContent>
                  {(ministries.data ?? []).map((m) => {
                    const list = available.filter((r) => r.ministryName === m.name);
                    return list.length ? (
                      <SelectGroup key={m.id}>
                        <SelectLabel>{m.name}</SelectLabel>
                        {list.map((r) => (
                          <SelectItem key={r.id} value={r.id}>
                            {r.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ) : null;
                  })}
                </SelectContent>
              </Select>
              <IconButton
                icon={Plus}
                label="Incluir função"
                variant="outline"
                disabled={!pick}
                onClick={() => {
                  setRoles((prev) => [...prev, { roleId: pick, priority: 3, status: "VALIDATED" }]);
                  setPick("");
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">P1 é a prioridade mais alta ao sugerir quem escalar.</p>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">Disponibilidade semanal</h3>
            {detail.isLoading && !isNew ? <Skeleton className="h-24" /> : <AvailabilityGrid value={availability} onChange={setAvailability} />}
          </section>

          {!isNew && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Datas bloqueadas</h3>
              <BlocksEditor
                blocks={blocks}
                onAdd={async (b) => {
                  await schedulesApi.addBlock(memberId as string, b);
                  await detail.refetch();
                  await refresh();
                }}
                onRemove={async (id) => {
                  await schedulesApi.removeBlock(memberId as string, id);
                  await detail.refetch();
                  await refresh();
                }}
              />
            </section>
          )}
        </div>
        <SheetFooter className="mt-6 gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Salvar
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export type { VolunteerDetail };
