import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, House, Plus } from "lucide-react";
import { useState } from "react";
import { DataTable, FilterBar, PageShell, StatusBadge, statusProps, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { formatDate } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { whenLabel } from "../shared/helpers";
import { CELL_STATUS, STATUS_OPTIONS, WEEKDAY_OPTIONS, cellKeys, type CellSummary } from "../shared/types";
import { CellFormSheet } from "./CellFormSheet";

type Filter = "nodeId" | "supervisorId" | "branchId" | "weekday" | "status";

/** `/celulas`: lista com filtros por rede, supervisor, filial, dia e situação. */
export default function CellsPage() {
  const { can } = usePermissions();
  const [creating, setCreating] = useState(false);
  const options = useQuery({ queryKey: cellKeys.options, queryFn: cellsApi.options, staleTime: 60_000 });
  const table = usePagedQuery<CellSummary, Filter>({
    queryKey: cellKeys.list,
    queryFn: (params) => cellsApi.list(params),
    filters: ["nodeId", "supervisorId", "branchId", "weekday", "status"],
    defaultFilters: { status: "ACTIVE" },
    defaultSort: { key: "name", order: "asc" },
  });

  const nodes = options.data?.nodes ?? [];
  const supervisors = new Map<string, string>();
  for (const n of nodes) for (const l of n.leaders) supervisors.set(l.memberId, l.name);

  const columns: DataTableColumn<CellSummary>[] = [
    {
      id: "name",
      header: "Célula",
      primary: true,
      cell: (c) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{c.name}</p>
          <p className="truncate text-xs text-muted-foreground">{c.nodePath.join(" › ") || "Sem rede"}</p>
        </div>
      ),
    },
    {
      id: "leaders",
      header: "Líderes",
      cell: (c) => c.leaders.map((l) => l.name).join(", ") || "—",
    },
    { id: "when", header: "Reunião", cell: (c) => whenLabel(c) },
    { id: "people", header: "Pessoas", align: "right", cell: (c) => c.participantsCount },
    {
      id: "report",
      header: "Último relatório",
      hideOnMobile: true,
      cell: (c) =>
        c.overdue ? (
          <StatusBadge label="Atrasado" tone="danger" icon={AlertTriangle} />
        ) : c.lastMeetingDate ? (
          formatDate(c.lastMeetingDate)
        ) : (
          "—"
        ),
    },
    { id: "status", header: "Situação", cell: (c) => <StatusBadge {...statusProps(CELL_STATUS, c.status)} /> },
  ];

  return (
    <PageShell
      title="Células"
      description="Pequenos grupos, líderes, participantes e frequência."
      icon={House}
      actions={
        can("CELLS", "EDIT") ? (
          <Button className="gap-2" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nova célula
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <FilterBar
          search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar por célula, líder ou bairro" }}
          selects={[
            {
              key: "nodeId",
              label: "Rede / supervisão",
              value: table.filters.nodeId ?? "",
              onChange: (v: string) => table.setFilter("nodeId", v),
              options: nodes.map((n) => ({ value: n.id, label: `${n.name} (${n.typeName})` })),
            },
            {
              key: "supervisorId",
              label: "Supervisor",
              value: table.filters.supervisorId ?? "",
              onChange: (v: string) => table.setFilter("supervisorId", v),
              options: [...supervisors].map(([value, label]) => ({ value, label })),
            },
            ...((options.data?.branches.length ?? 0) > 1
              ? [
                  {
                    key: "branchId",
                    label: "Filial",
                    value: table.filters.branchId ?? "",
                    onChange: (v: string) => table.setFilter("branchId", v),
                    options: (options.data?.branches ?? []).map((b) => ({ value: b.id, label: b.name })),
                  },
                ]
              : []),
            {
              key: "weekday",
              label: "Dia",
              value: table.filters.weekday ?? "",
              onChange: (v: string) => table.setFilter("weekday", v),
              options: WEEKDAY_OPTIONS,
            },
            {
              key: "status",
              label: "Situação",
              value: table.filters.status ?? "",
              onChange: (v: string) => table.setFilter("status", v),
              options: STATUS_OPTIONS,
              allLabel: "Todas",
            },
          ]}
          hasActiveFilters={table.hasActiveFilters}
          onClear={table.reset}
        />
        <DataTable
          columns={columns}
          rowKey={(c) => c.id}
          rowHref={(c) => `/celulas/${c.id}`}
          empty={{ title: "Nenhuma célula encontrada", description: "Ajuste os filtros ou crie a primeira célula.", icon: House }}
          {...table.tableProps}
        />
      </div>
      <CellFormSheet open={creating} onOpenChange={setCreating} />
    </PageShell>
  );
}
