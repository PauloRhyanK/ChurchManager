import { Link } from "react-router-dom";
import { DataTable, StatusBadge, statusProps, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { formatDate } from "@/lib/format";
import { LIST_FILTERS, taskKeys, tasksApi, type ListFilter } from "./api";
import { MEDIA_TASK_STATUS } from "./labels";
import { useOpenTask } from "./paths";
import { DueBadge, UrgentBadge } from "./TaskCard";
import { FilterSwitch, TasksShell, TasksToolbar } from "./TasksToolbar";
import type { TaskCard } from "./types";

/** `/midia/demandas/lista`: a tabela, com o que o quadro não mostra (canceladas, publicadas antigas, um pedido só). */
export default function TaskListPage() {
  const { can } = usePermissions();
  /** A rota de pedidos abre para quem só vê a coordenação. */
  const canOpenRequest = can("MEDIA_ADMIN", "VIEW");
  const openTask = useOpenTask();
  const table = usePagedQuery<TaskCard, ListFilter>({
    queryKey: taskKeys.list,
    queryFn: tasksApi.list,
    filters: LIST_FILTERS,
    defaultSort: { key: "due", order: "asc" },
  });

  const columns: DataTableColumn<TaskCard>[] = [
    { id: "number", header: "Nº", sortable: true, cell: (t) => <span className="tabular-nums">#{t.number}</span> },
    {
      id: "title",
      header: "Peça",
      primary: true,
      cell: (t) => (
        <div className="min-w-0">
          <button type="button" className="text-left font-medium hover:underline" onClick={() => openTask(t.id)}>
            {t.title}
          </button>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {t.pieceTypeName}
            {t.urgent && <UrgentBadge />}
          </div>
        </div>
      ),
    },
    { id: "status", header: "Situação", cell: (t) => <StatusBadge {...statusProps(MEDIA_TASK_STATUS, t.status)} /> },
    { id: "assignee", header: "Responsável", cell: (t) => t.assignee?.name ?? "—" },
    {
      id: "due",
      header: "Prazo",
      sortable: true,
      cell: (t) => (t.dueState === "NONE" ? formatDate(t.dueDate) : <DueBadge dueDate={t.dueDate} dueState={t.dueState} />),
    },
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
    <TasksShell view="list">
      <TasksToolbar
        state={table}
        extraSelects={[
          {
            key: "status",
            label: "Situação",
            value: table.filters.status,
            options: Object.entries(MEDIA_TASK_STATUS).map(([value, { label }]) => ({ value, label })),
            onChange: (v) => table.setFilter("status", v),
            allLabel: "Todas as situações",
          },
        ]}
      >
        <FilterSwitch
          label="Mostrar canceladas"
          checked={table.filters.includeCanceled === "true"}
          onChange={(on) => table.setFilter("includeCanceled", on ? "true" : "")}
        />
      </TasksToolbar>
      {table.filters.requestId && (
        <p className="text-sm text-muted-foreground">Mostrando só as demandas de um pedido. Use “Limpar filtros” para ver todas.</p>
      )}
      <DataTable
        {...table.tableProps}
        columns={columns}
        rowKey={(t) => t.id}
        onRowClick={(t) => openTask(t.id)}
        empty={{ title: "Nenhuma demanda", description: "As demandas nascem de um pedido aceito ou em “Nova demanda”." }}
      />
    </TasksShell>
  );
}
