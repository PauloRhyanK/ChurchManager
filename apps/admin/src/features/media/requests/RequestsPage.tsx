import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Plus } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { DataTable, FilterBar, PageShell, StatusBadge, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { useMediaAccess } from "../access";
import { NewRequestSheet } from "./NewRequestSheet";
import { RequestSidePanel } from "./RequestSidePanel";
import { mediaRequestKeys, mediaRequestsApi } from "./api";
import type { RequestListItem } from "./types";

type Filter = "status" | "urgent" | "ministryId" | "dueFrom" | "dueTo";

const ENTRY = "RECEIVED,NEEDS_INFO";
const BASE = "/midia/pedidos";

const columns: DataTableColumn<RequestListItem>[] = [
  {
    id: "request",
    header: "Pedido",
    primary: true,
    cell: (r) => (
      <div className="min-w-0">
        <p className="font-medium">
          #{r.number} · {r.title}
        </p>
        <p className="text-xs text-muted-foreground">{r.requesterName}</p>
      </div>
    ),
  },
  { id: "ministry", header: "Ministério", cell: (r) => r.ministry?.name ?? r.ministryOther ?? "—" },
  {
    id: "items",
    header: "Peças",
    cell: (r) => r.items.map((i) => (i.quantity > 1 ? `${i.pieceTypeName} ×${i.quantity}` : i.pieceTypeName)).join(", "),
  },
  { id: "dueDate", header: "Data pedida", cell: (r) => formatDate(r.dueDate) },
  {
    id: "urgent",
    header: "Prazo",
    cell: (r) => (r.urgent ? <StatusBadge label="urgente" tone="danger" /> : <StatusBadge label="no prazo" tone="neutral" />),
  },
];

/** `/midia/pedidos` e `/midia/pedidos/:id`: triagem dos pedidos, com o pedido aberto no painel lateral. */
export default function RequestsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const { isAdmin } = useMediaAccess();
  const [creating, setCreating] = useState(false);

  const table = usePagedQuery<RequestListItem, Filter>({
    queryKey: mediaRequestKeys.list,
    queryFn: mediaRequestsApi.list,
    filters: ["status", "urgent", "ministryId", "dueFrom", "dueTo"],
    defaultFilters: { status: ENTRY },
  });
  const stats = useQuery({ queryKey: mediaRequestKeys.stats, queryFn: mediaRequestsApi.stats });
  const form = useQuery({ queryKey: mediaRequestKeys.form, queryFn: mediaRequestsApi.form });

  const s = stats.data;
  const groups = [
    { value: ENTRY, label: "Na entrada", count: s ? s.RECEIVED + s.NEEDS_INFO : undefined },
    { value: "ACCEPTED", label: "Aceitos", count: s?.ACCEPTED },
    { value: "REJECTED", label: "Recusados", count: s?.REJECTED },
    { value: "CANCELED", label: "Cancelados", count: s?.CANCELED },
  ];

  const open = (requestId: string) => navigate({ pathname: `${BASE}/${requestId}`, search });

  return (
    <PageShell
      title="Pedidos"
      description="Triagem dos pedidos de material recebidos."
      icon={ClipboardList}
      actions={
        isAdmin && (
          <Button className="gap-2" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo pedido
          </Button>
        )
      }
    >
      <div className="flex flex-wrap gap-2" role="group" aria-label="Situação do pedido">
        {groups.map((g) => (
          <button
            key={g.value}
            type="button"
            aria-pressed={table.filters.status === g.value}
            onClick={() => table.setFilter("status", g.value)}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm transition-colors",
              table.filters.status === g.value ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted",
            )}
          >
            {g.label}
            {g.count !== undefined && <span className="text-xs text-muted-foreground">{g.count}</span>}
          </button>
        ))}
      </div>

      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar por número, título ou solicitante" }}
        selects={[
          {
            key: "urgent",
            label: "Urgência",
            value: table.filters.urgent,
            options: [{ value: "true", label: "Só urgentes" }],
            onChange: (v) => table.setFilter("urgent", v),
            allLabel: "Todos os pedidos",
          },
          {
            key: "ministryId",
            label: "Ministério",
            value: table.filters.ministryId,
            options: (form.data?.ministries ?? []).map((m) => ({ value: m.id, label: m.name })),
            onChange: (v) => table.setFilter("ministryId", v),
            allLabel: "Todos os ministérios",
          },
        ]}
        period={{
          value: { from: table.filters.dueFrom, to: table.filters.dueTo },
          onChange: (range) => table.setPeriod(range, { from: "dueFrom", to: "dueTo" }),
          allowAll: true,
        }}
        hasActiveFilters={table.hasActiveFilters}
        onClear={table.reset}
      />

      <DataTable
        {...table.tableProps}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={(r) => open(r.id)}
        empty={{ title: "Nenhum pedido aqui", description: "Quando chegar um pedido nesta situação, ele aparece nesta lista." }}
      />

      <RequestSidePanel id={id} isAdmin={isAdmin} onClose={() => navigate({ pathname: BASE, search })} />
      <NewRequestSheet open={creating} onOpenChange={setCreating} onCreated={open} />
    </PageShell>
  );
}
