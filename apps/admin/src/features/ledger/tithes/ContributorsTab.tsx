import { FileText, Printer, Users, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DataTable, ExportMenu, FilterBar, IconButton, StatGrid, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { getApiErrorMessage } from "@/lib/api";
import { exportTable } from "@/lib/export";
import { formatCents, formatDate } from "@/lib/format";
import { LEDGER_KEY } from "../shared";
import { NativeSelect } from "./NativeSelect";
import { PrintOverlay } from "./PrintOverlay";
import { StatementPage } from "./StatementPage";
import { tithesApi, type Contributor, type Statement, type TitheMeta } from "./tithes-api";
import { useQuery } from "@tanstack/react-query";

type Filter = "from" | "to" | "branchId";

export function ContributorsTab() {
  const year = new Date().getFullYear();
  const table = usePagedQuery<Contributor, Filter>({
    queryKey: [...LEDGER_KEY, "tithes", "contributors"],
    queryFn: (p) => tithesApi.contributors(p),
    filters: ["from", "to", "branchId"],
    defaultFilters: { from: `${year}-01-01`, to: `${year}-12-31` },
    paramPrefix: "ct_",
  });
  const meta = useQuery<TitheMeta>({ queryKey: [...LEDGER_KEY, "tithes", "meta"], queryFn: tithesApi.meta });
  const [stmtYear, setStmtYear] = useState(String(year - 1));
  const [printing, setPrinting] = useState<Statement[] | null>(null);
  const [busy, setBusy] = useState(false);
  const summary = (table.query.data as { summary?: { totalCents: number; contributors: number } } | undefined)?.summary;

  async function issue(memberIds?: string[]) {
    setBusy(true);
    try {
      const y = Number(stmtYear);
      const r = memberIds?.length === 1
        ? { items: [await tithesApi.statement(memberIds[0], y)], truncated: false }
        : await tithesApi.statements({ year: y, branchId: table.filters.branchId, q: table.search || undefined, memberIds: memberIds?.join(",") });
      if (!r.items.length) return toast.info("Ninguém com contribuição neste ano.");
      if (r.truncated) toast.info("Emitidos os primeiros 300 informes. Refine o filtro.");
      setPrinting(r.items);
    } catch (err) {
      toast.error("Não foi possível emitir", { description: getApiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function exportList(format: "csv" | "xlsx") {
    const all: Contributor[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const r = await tithesApi.contributors({ ...table.params, page, limit: 100 });
      all.push(...r.items);
      if (all.length >= r.total) break;
    }
    await exportTable(format, "contribuintes", [
      { header: "Nome", value: (c: Contributor) => c.name, width: 32 },
      { header: "Total no período (R$)", value: (c: Contributor) => c.totalCents / 100, format: "#,##0.00" },
      { header: "Lançamentos", value: (c: Contributor) => c.count },
      { header: "Último dízimo", value: (c: Contributor) => c.lastTitheDate ?? "" },
      { header: "Meses com contribuição (12m)", value: (c: Contributor) => c.monthsLast12 },
    ], all);
  }

  const columns: DataTableColumn<Contributor>[] = useMemo(
    () => [
      { id: "name", header: "Membro", primary: true, cell: (c) => <span className="font-medium">{c.name}</span> },
      { id: "total", header: "No período", align: "right", cell: (c) => <span className="tabular-nums">{formatCents(c.totalCents)}</span> },
      { id: "last", header: "Último dízimo", cell: (c) => (c.lastTitheDate ? formatDate(c.lastTitheDate) : "—"), hideOnMobile: true },
      { id: "freq", header: "Frequência", cell: (c) => `${c.monthsLast12} de 12 meses` },
      {
        id: "actions",
        header: <span className="sr-only">Ações</span>,
        className: "w-12",
        cell: (c) => (
          <span data-row-ignore className="flex justify-end">
            <IconButton icon={FileText} label={`Informe de ${stmtYear}`} disabled={busy} onClick={() => void issue([c.memberId])} />
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stmtYear, busy],
  );

  return (
    <div className="space-y-4">
      <StatGrid
        columns={2}
        loading={table.query.isLoading}
        items={[
          { title: "Total no período", value: formatCents(summary?.totalCents ?? 0), icon: Wallet },
          { title: "Contribuintes", value: String(summary?.contributors ?? 0), icon: Users },
        ]}
      />
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar membro" }}
        period={{ value: { from: table.filters.from ?? "", to: table.filters.to ?? "" }, onChange: (r) => table.setPeriod(r), allowAll: true }}
        selects={[
          {
            key: "branchId",
            label: "Filial",
            value: table.filters.branchId ?? "",
            options: (meta.data?.branches ?? []).map((b) => ({ value: b.id, label: b.name })),
            onChange: (v) => table.setFilter("branchId", v),
          },
        ]}
        actions={
          <span className="flex items-center gap-1">
            <Input
              type="number"
              aria-label="Ano do informe"
              className="h-9 w-20"
              value={stmtYear}
              min={2000}
              max={2100}
              onChange={(e) => setStmtYear(e.target.value)}
            />
            <IconButton icon={Printer} label={`Emitir informes de ${stmtYear} (todos do filtro)`} variant="outline" disabled={busy} onClick={() => void issue()} />
            <ExportMenu onExport={exportList} />
          </span>
        }
      />
      <DataTable
        columns={columns}
        data={table.query.data}
        rowKey={(c) => c.memberId}
        isLoading={table.query.isLoading}
        isFetching={table.query.isFetching}
        error={table.query.error}
        onRetry={() => table.query.refetch()}
        onPageChange={table.setPage}
        onLimitChange={table.setLimit}
        empty={{ title: "Nenhum contribuinte identificado no período." }}
      />
      {printing && (
        <PrintOverlay onClose={() => setPrinting(null)}>
          {printing.map((s) => (
            <StatementPage key={s.member.id} s={s} />
          ))}
        </PrintOverlay>
      )}
    </div>
  );
}
