import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DataTable, FilterBar, StatusBadge, statusProps, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { AccountSelect, LEDGER_KEY, useInvalidateLedger } from "../shared";
import { CountDetail } from "./CountDetail";
import { COUNT_STATUS } from "./count-status";
import { NativeSelect } from "./NativeSelect";
import { tithesApi, type CountListItem, type CountStatus } from "./tithes-api";

function nowLocalInput() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function NewCountSheet({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [at, setAt] = useState(nowLocalInput());
  const [serviceId, setServiceId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [saving, setSaving] = useState(false);
  const services = useQuery({ queryKey: [...LEDGER_KEY, "tithes", "services"], queryFn: tithesApi.worshipServices, enabled: open });
  const meta = useQuery({ queryKey: [...LEDGER_KEY, "tithes", "meta"], queryFn: tithesApi.meta, enabled: open });

  async function save() {
    if (!title.trim()) return toast.error("Dê um título à contagem.");
    if (!accountId) return toast.error("Escolha o caixa de destino.");
    setSaving(true);
    try {
      const c = await tithesApi.createCount({
        title: title.trim(),
        occurredAt: new Date(at).toISOString(),
        worshipServiceId: serviceId || undefined,
        branchId: branchId || undefined,
        accountId,
      });
      setTitle("");
      onOpenChange(false);
      onCreated(c.id);
    } catch (err) {
      toast.error("Não foi possível criar", { description: getApiErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader><SheetTitle>Nova contagem de culto</SheetTitle></SheetHeader>
        <div className="mt-4 space-y-3">
          <div className="space-y-1"><label className="text-xs font-medium text-muted-foreground">Título</label>
            <Input value={title} maxLength={255} placeholder="Culto de domingo à noite" onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="space-y-1"><label className="text-xs font-medium text-muted-foreground">Data e hora</label>
            <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></div>
          <div className="space-y-1"><label className="text-xs font-medium text-muted-foreground">Culto (opcional)</label>
            <NativeSelect value={serviceId} onChange={(v) => {
              setServiceId(v);
              const s = services.data?.find((x) => x.id === v);
              if (s && !title.trim()) setTitle(s.name);
            }} placeholder="Sem culto vinculado"
              options={(services.data ?? []).map((s) => ({ value: s.id, label: `${s.name} · ${formatDate(s.date)} ${s.startTime}` }))} /></div>
          <div className="space-y-1"><label className="text-xs font-medium text-muted-foreground">Filial (opcional)</label>
            <NativeSelect value={branchId} onChange={setBranchId} placeholder="Sem filial" options={(meta.data?.branches ?? []).map((b) => ({ value: b.id, label: b.name }))} /></div>
          <div className="space-y-1"><label className="text-xs font-medium text-muted-foreground">Caixa de destino</label>
            <AccountSelect value={accountId} onChange={setAccountId} /></div>
          <Button className="w-full" disabled={saving} onClick={() => void save()}>Criar e contar</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function CountsTab() {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const invalidate = useInvalidateLedger();
  const qc = useQueryClient();
  const table = usePagedQuery<CountListItem, "status">({
    queryKey: [...LEDGER_KEY, "tithes", "counts"],
    queryFn: (p) => tithesApi.counts(p),
    filters: ["status"],
    paramPrefix: "cc_",
  });
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const columns: DataTableColumn<CountListItem>[] = useMemo(
    () => [
      { id: "date", header: "Data", cell: (c) => formatDate(c.occurredAt, "datetime"), className: "whitespace-nowrap" },
      { id: "title", header: "Contagem", primary: true, cell: (c) => <span className="font-medium">{c.title}</span> },
      { id: "counters", header: "Contadores", hideOnMobile: true, cell: (c) => [c.counterOneName, c.counterTwoName].filter(Boolean).join(" e ") || "—" },
      { id: "total", header: "Total", align: "right", cell: (c) => <span className="tabular-nums">{formatCents(c.countedTotalCents)}</span> },
      {
        id: "diff",
        header: "Diferença",
        align: "right",
        hideOnMobile: true,
        cell: (c) => (c.differenceCents ? <span className="tabular-nums text-red-700">{formatCents(c.differenceCents)}</span> : "—"),
      },
      { id: "status", header: "Situação", cell: (c) => <StatusBadge {...statusProps(COUNT_STATUS, c.status)} /> },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <FilterBar
        selects={[
          {
            key: "status",
            label: "Situação",
            value: table.filters.status ?? "",
            options: (Object.keys(COUNT_STATUS) as CountStatus[]).map((k) => ({ value: k, label: COUNT_STATUS[k].label })),
            onChange: (v) => table.setFilter("status", v),
          },
        ]}
        actions={canEdit ? <Button className="gap-2" onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Nova contagem</Button> : undefined}
      />
      <DataTable
        columns={columns}
        data={table.query.data}
        rowKey={(c) => c.id}
        isLoading={table.query.isLoading}
        isFetching={table.query.isFetching}
        error={table.query.error}
        onRetry={() => table.query.refetch()}
        onPageChange={table.setPage}
        onLimitChange={table.setLimit}
        onRowClick={(c) => setOpenId(c.id)}
        empty={{ title: "Nenhuma contagem ainda.", description: "Crie a contagem do culto para dois contadores conferirem." }}
      />
      <NewCountSheet open={creating} onOpenChange={setCreating} onCreated={(id) => { qc.invalidateQueries({ queryKey: [...LEDGER_KEY, "tithes", "counts"] }); setOpenId(id); }} />
      <CountDetail
        id={openId}
        onClose={() => setOpenId(null)}
        onChanged={() => {
          qc.invalidateQueries({ queryKey: [...LEDGER_KEY, "tithes", "counts"] });
          invalidate();
        }}
      />
    </div>
  );
}
