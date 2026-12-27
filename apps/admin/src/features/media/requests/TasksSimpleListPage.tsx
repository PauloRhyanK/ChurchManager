import { KanbanSquare } from "lucide-react";
import { Link } from "react-router-dom";
import { DataTable, FilterBar, PageShell, StatusBadge, statusProps, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { formatDate } from "@/lib/format";
import { mediaRequestKeys, mediaRequestsApi } from "./api";
import { MEDIA_TASK_STATUS } from "./labels";
import type { TaskListItem } from "./types";

type Filter = "status" | "requestId";

/** `/midia/demandas`: lista simples das demandas (o quadro vem na etapa 3). Aceita `?requestId=`. */
export default function TasksSimpleListPage() {
  const { can } = usePermissions();
  const canOpenRequest = can("MEDIA_ADMIN", "VIEW");
  const table = usePagedQuery<TaskListItem, Filter>({
    queryKey: mediaRequestKeys.tasks,
    queryFn: mediaRequestsApi.tasks,
    filters: ["status", "requestId"],
  });

  const columns: DataTableColumn<TaskListItem>[] = [
    { id: "number", header: "Nº", cell: (t) => `#${t.number}` },
    {
      id: "title",
      header: "Peça",
      primary: true,
      cell: (t) => (
        <div className="min-w-0">
          <p className="font-medium">{t.title}</p>
          {t.pieceTypeName && <p className="text-xs text-muted-foreground">{t.pieceTypeName}</p>}
        </div>
      ),
    },
    { id: "status", header: "Situação", cell: (t) => <StatusBadge {...statusProps(MEDIA_TASK_STATUS, t.status)} /> },
    { id: "assignee", header: "Responsável", cell: (t) => t.assignee?.name ?? "—" },
    { id: "dueDate", header: "Prazo", cell: (t) => formatDate(t.dueDate) },
    {
      id: "request",
      header: "Pedido de origem",
      cell: (t) => {
        if (!t.request) return "—";
        const label = `#${t.request.number}`;
        return canOpenRequest ? (
          <Link to={`/midia/pedidos/${t.request.id}`} className="text-primary underline">
            {label}
          </Link>
        ) : (
          label
        );
      },
    },
  ];

  return (
    <PageShell title="Demandas" description="Peças que a equipe de mídia está produzindo." icon={KanbanSquare}>
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar demanda" }}
        selects={[
          {
            key: "status",
            label: "Situação",
            value: table.filters.status,
            options: Object.entries(MEDIA_TASK_STATUS).map(([value, { label }]) => ({ value, label })),
            onChange: (v) => table.setFilter("status", v),
            allLabel: "Todas as situações",
          },
        ]}
        hasActiveFilters={table.hasActiveFilters}
        onClear={table.reset}
      />
      {table.filters.requestId && (
        <p className="text-sm text-muted-foreground">Mostrando só as demandas de um pedido. Use “Limpar filtros” para ver todas.</p>
      )}
      <DataTable
        {...table.tableProps}
        columns={columns}
        rowKey={(t) => t.id}
        empty={{ title: "Nenhuma demanda", description: "As demandas nascem quando um pedido é aceito." }}
      />
    </PageShell>
  );
}
