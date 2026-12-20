import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarOff, Pencil, Plus, Trash2, UserCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, DataTable, FilterBar, IconButton, PageShell, PersonAvatar, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { VolunteerListItem } from "../shared/types";
import { VolunteerSheet } from "./VolunteerSheet";

export default function VolunteersPage() {
  const { can } = usePermissions();
  const canEdit = can("SCHEDULES", "EDIT");
  const qc = useQueryClient();
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const table = usePagedQuery<VolunteerListItem, "ministryId">({
    queryKey: [...SCHEDULES_KEY, "volunteers"],
    queryFn: (p) => schedulesApi.volunteers(p),
    filters: ["ministryId"],
  });
  const [sheet, setSheet] = useState<{ memberId: string | null } | null>(null);
  const [toRemove, setToRemove] = useState<VolunteerListItem | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => schedulesApi.removeVolunteer(id),
    onSuccess: () => {
      toast.success("Voluntário removido das escalas.");
      qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
    },
  });

  const columns: DataTableColumn<VolunteerListItem>[] = [
    {
      id: "name",
      header: "Voluntário",
      primary: true,
      cell: (v) => (
        <div className="flex min-w-0 items-center gap-3">
          <PersonAvatar name={v.name} size="sm" />
          <p className="truncate font-medium">{v.name}</p>
        </div>
      ),
    },
    {
      id: "roles",
      header: "Funções",
      cell: (v) => (
        <div className="flex flex-wrap gap-1">
          {v.roles.map((r) => (
            <Badge key={r.roleId} variant={r.status === "VALIDATED" ? "secondary" : "outline"} title={r.status === "VALIDATED" ? `Prioridade P${r.priority}` : "Função em validação"}>
              {r.roleName} · P{r.priority}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      id: "avail",
      header: "Disponibilidade",
      hideOnMobile: true,
      cell: (v) => (
        <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          {v.hasAvailability ? "Definida" : "Sempre"}
          {v.upcomingBlocks > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-700" title="Datas bloqueadas futuras">
              <CalendarOff className="h-3.5 w-3.5" aria-hidden="true" />
              {v.upcomingBlocks}
            </span>
          )}
        </span>
      ),
    },
  ];
  if (canEdit) {
    columns.push({
      id: "actions",
      header: "",
      align: "right",
      cell: (v) => (
        <div className="flex justify-end">
          <IconButton icon={Pencil} label="Editar voluntário" onClick={() => setSheet({ memberId: v.memberId })} />
          <IconButton icon={Trash2} label="Remover das escalas" onClick={() => setToRemove(v)} />
        </div>
      ),
    });
  }

  return (
    <PageShell
      title="Voluntários"
      icon={UserCheck}
      description="Pessoas da igreja que servem nas escalas, com as funções que exercem."
      actions={
        canEdit && (
          <Button onClick={() => setSheet({ memberId: null })}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Novo voluntário
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <FilterBar
          search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar pelo nome" }}
          selects={[
            {
              key: "ministryId",
              label: "Ministério",
              value: table.filters.ministryId ?? "",
              onChange: (v: string) => table.setFilter("ministryId", v),
              options: (ministries.data ?? []).map((m) => ({ value: m.id, label: m.name })),
            },
          ]}
          hasActiveFilters={table.hasActiveFilters}
          onClear={table.reset}
        />
        <DataTable
          columns={columns}
          rowKey={(v) => v.memberId}
          empty={{ title: "Nenhum voluntário", description: "Inclua pessoas com as funções que podem exercer." }}
          {...table.tableProps}
        />
      </div>
      {sheet && <VolunteerSheet memberId={sheet.memberId} open onClose={() => setSheet(null)} />}
      <ConfirmDialog
        open={!!toRemove}
        onOpenChange={(o) => !o && setToRemove(null)}
        title={`Remover ${toRemove?.name ?? ""} das escalas?`}
        description="As funções, a disponibilidade e os bloqueios dele serão apagados. A ficha em Pessoas continua."
        confirmLabel="Remover"
        destructive
        onConfirm={() => toRemove && remove.mutateAsync(toRemove.memberId)}
      />
    </PageShell>
  );
}
