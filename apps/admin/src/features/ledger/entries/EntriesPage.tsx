import {
  ArrowDownCircle,
  ArrowLeftRight,
  ArrowUpCircle,
  Ban,
  CheckCircle2,
  Clock,
  Layers,
  Paperclip,
  Pencil,
  Plus,
  Repeat,
  Undo2,
  Wallet,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  ConfirmDialog,
  DataTable,
  ExportMenu,
  FilterBar,
  FormRow,
  IconButton,
  PageShell,
  SideSheetForm,
  StatGrid,
  StatusBadge,
  statusProps,
  usePagedQuery,
  type DataTableColumn,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { exportTable } from "@/lib/export";
import { formatCents, formatDate, monthRange, toDateInputValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CategorySelect,
  ENTRY_STATUS,
  EntryFormSheet,
  LEDGER_KEY,
  PayEntrySheet,
  SOURCE_LABELS,
  TransferSheet,
  entryStatusKey,
  ledgerApi,
  useInvalidateLedger,
  useLedgerLookups,
  type LedgerEntriesPage,
  type LedgerEntry,
} from "../shared";

type Filter = "kind" | "status" | "dateField" | "from" | "to" | "accountId" | "categoryId" | "costCenterId";

const DATE_FIELD_OPTIONS = [
  { value: "competence", label: "Por competência" },
  { value: "due", label: "Por vencimento" },
  { value: "paid", label: "Por pagamento" },
];

const cancelSchema = z.object({ reason: z.string().trim().min(1, "Informe o motivo.").max(255, "Máximo de 255 caracteres.") });

/** Valor com sinal e cor: entrada verde, saída vermelha, transferência neutra. */
function Amount({ e }: { e: LedgerEntry }) {
  const value = e.status === "PAID" && e.paidAmountCents != null ? e.paidAmountCents : e.amountCents;
  const sign = e.kind === "INCOME" ? "+" : e.kind === "EXPENSE" ? "−" : "";
  return (
    <span
      className={cn(
        "font-medium tabular-nums",
        e.kind === "INCOME" && "text-emerald-700",
        e.kind === "EXPENSE" && "text-red-700",
        e.status === "CANCELED" && "text-muted-foreground line-through",
      )}
    >
      {sign} {formatCents(value)}
    </span>
  );
}

export default function EntriesPage() {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const invalidate = useInvalidateLedger();
  const { data: lookups } = useLedgerLookups();
  const today = toDateInputValue(new Date());
  const month = monthRange(0);

  const table = usePagedQuery<LedgerEntry, Filter>({
    queryKey: [...LEDGER_KEY, "entries"],
    queryFn: (params) => ledgerApi.entries(params),
    filters: ["kind", "status", "dateField", "from", "to", "accountId", "categoryId", "costCenterId"],
    defaultFilters: { dateField: "competence", from: month.from, to: month.to },
    defaultLimit: 20,
  });
  const summary = (table.query.data as LedgerEntriesPage | undefined)?.summary;

  const [form, setForm] = useState<{ kind: "INCOME" | "EXPENSE"; entry: LedgerEntry | null } | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [paying, setPaying] = useState<LedgerEntry[] | null>(null);
  const [canceling, setCanceling] = useState<LedgerEntry | null>(null);
  const [unpaying, setUnpaying] = useState<LedgerEntry | null>(null);

  const dateField = table.filters.dateField || "competence";
  const dateLabel = dateField === "due" ? "Vencimento" : dateField === "paid" ? "Pagamento" : "Competência";
  const dateOf = (e: LedgerEntry) => (dateField === "due" ? e.dueDate : dateField === "paid" ? e.paidAt : e.competenceDate);

  const columns: DataTableColumn<LedgerEntry>[] = useMemo(
    () => [
      { id: "date", header: dateLabel, cell: (e) => formatDate(dateOf(e) ?? e.competenceDate), className: "whitespace-nowrap" },
      {
        id: "description",
        header: "Descrição",
        primary: true,
        cell: (e) => (
          <span className="flex min-w-0 flex-col">
            <span className="flex items-center gap-1.5 font-medium">
              <span className="truncate">{e.description}</span>
              {e.attachmentCount > 0 && <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={`${e.attachmentCount} anexo(s)`} />}
              {e.installmentNumber && <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={`Parcela ${e.installmentNumber} de ${e.installmentTotal}`} />}
              {e.recurrenceId && <Repeat className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Recorrente" />}
            </span>
            {e.source !== "MANUAL" && e.source !== "RECURRENCE" && (
              <span className="text-xs text-muted-foreground">{SOURCE_LABELS[e.source]}</span>
            )}
          </span>
        ),
      },
      {
        id: "category",
        header: "Categoria",
        cell: (e) => (e.kind === "TRANSFER" ? <span className="text-muted-foreground">Transferência</span> : (e.categoryName ?? "—")),
        hideOnMobile: true,
      },
      {
        id: "costCenter",
        header: "Centro de custo",
        cell: (e) => (e.splits.length ? e.splits.map((s) => s.costCenterName).join(", ") : "—"),
        hideOnMobile: true,
      },
      {
        id: "account",
        header: "Conta",
        cell: (e) => (e.kind === "TRANSFER" ? `${e.accountName} → ${e.transferAccountName}` : e.accountName),
      },
      { id: "amount", header: "Valor", align: "right", cell: (e) => <Amount e={e} /> },
      {
        id: "status",
        header: "Situação",
        cell: (e) => <StatusBadge {...statusProps(ENTRY_STATUS, entryStatusKey(e, today))} />,
      },
      {
        id: "actions",
        header: <span className="sr-only">Ações</span>,
        className: "w-44",
        cell: (e) =>
          canEdit ? (
            <span className="flex justify-end gap-0.5" data-row-ignore>
              {e.status === "OPEN" && e.kind !== "TRANSFER" && (
                <IconButton
                  icon={CheckCircle2}
                  label={e.kind === "INCOME" ? "Receber" : "Pagar"}
                  disabled={e.approvalStatus === "PENDING" || e.approvalStatus === "REJECTED"}
                  onClick={() => setPaying([e])}
                />
              )}
              {e.status === "PAID" && e.kind !== "TRANSFER" && !e.reconciled && (
                <IconButton icon={Undo2} label="Desfazer pagamento" onClick={() => setUnpaying(e)} />
              )}
              {e.kind !== "TRANSFER" && e.status !== "CANCELED" && (
                <IconButton icon={Pencil} label="Editar" onClick={() => setForm({ kind: e.kind as "INCOME" | "EXPENSE", entry: e })} />
              )}
              {e.kind !== "TRANSFER" && e.status !== "CANCELED" && (
                <IconButton icon={Paperclip} label="Anexar comprovante" onClick={() => setForm({ kind: e.kind as "INCOME" | "EXPENSE", entry: e })} />
              )}
              {e.status !== "CANCELED" && !e.reconciled && <IconButton icon={Ban} label="Cancelar" onClick={() => setCanceling(e)} />}
            </span>
          ) : null,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, dateField, today],
  );

  const rows = table.query.data?.items ?? [];

  async function exportList(format: "csv" | "xlsx") {
    try {
      const all = await ledgerApi.entries({ ...table.params, page: 1, limit: 100 });
      await exportTable(
        format,
        "lancamentos",
        [
          { header: "Competência", value: (e: LedgerEntry) => e.competenceDate },
          { header: "Vencimento", value: (e: LedgerEntry) => e.dueDate ?? "" },
          { header: "Pagamento", value: (e: LedgerEntry) => e.paidAt ?? "" },
          { header: "Descrição", value: (e: LedgerEntry) => e.description, width: 32 },
          { header: "Categoria", value: (e: LedgerEntry) => e.categoryName ?? "" },
          { header: "Conta", value: (e: LedgerEntry) => e.accountName },
          { header: "Situação", value: (e: LedgerEntry) => statusProps(ENTRY_STATUS, entryStatusKey(e, today)).label },
          {
            header: "Valor (R$)",
            value: (e: LedgerEntry) => ((e.kind === "EXPENSE" ? -1 : 1) * (e.paidAmountCents ?? e.amountCents)) / 100,
            format: "#,##0.00",
          },
        ],
        all.items,
      );
      if (all.total > all.items.length) toast.info(`Exportados os primeiros ${all.items.length} de ${all.total}. Refine o filtro.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  return (
    <PageShell
      title="Lançamentos"
      icon={ArrowLeftRight}
      description="Entradas, saídas e transferências."
      actions={
        canEdit ? (
          <>
            <Button className="gap-2" onClick={() => setForm({ kind: "INCOME", entry: null })}>
              <ArrowUpCircle className="h-4 w-4" aria-hidden="true" /> Nova entrada
            </Button>
            <Button variant="outline" className="gap-2" onClick={() => setForm({ kind: "EXPENSE", entry: null })}>
              <ArrowDownCircle className="h-4 w-4" aria-hidden="true" /> Nova saída
            </Button>
            <IconButton icon={ArrowLeftRight} label="Transferência entre contas" variant="outline" onClick={() => setTransferOpen(true)} />
          </>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <Tabs value={table.filters.kind || "all"} onValueChange={(v) => table.setFilter("kind", v === "all" ? "" : v)}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="all">Todos</TabsTrigger>
            <TabsTrigger value="INCOME">Entradas</TabsTrigger>
            <TabsTrigger value="EXPENSE">Saídas</TabsTrigger>
            <TabsTrigger value="TRANSFER">Transferências</TabsTrigger>
          </TabsList>
        </Tabs>

        <StatGrid
          columns={4}
          loading={table.query.isLoading}
          items={[
            { title: "Recebido", value: formatCents(summary?.receivedCents ?? 0), icon: ArrowUpCircle, iconColor: "text-emerald-600" },
            { title: "Pago", value: formatCents(summary?.paidCents ?? 0), icon: ArrowDownCircle, iconColor: "text-red-600" },
            { title: "Saldo do filtro", value: formatCents(summary?.balanceCents ?? 0), icon: Wallet },
            {
              title: "Em aberto",
              value: formatCents((summary?.openIncomeCents ?? 0) - (summary?.openExpenseCents ?? 0)),
              icon: Clock,
              hint: `A receber ${formatCents(summary?.openIncomeCents ?? 0)} · a pagar ${formatCents(summary?.openExpenseCents ?? 0)}`,
            },
          ]}
        />

        <FilterBar
          search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar descrição, documento ou fornecedor" }}
          period={{
            value: { from: table.filters.from ?? "", to: table.filters.to ?? "" },
            onChange: (r) => table.setPeriod(r),
            allowAll: true,
          }}
          selects={[
            {
              key: "dateField",
              label: "Data",
              value: dateField,
              allLabel: false,
              options: DATE_FIELD_OPTIONS,
              onChange: (v) => table.setFilter("dateField", v),
            },
            {
              key: "status",
              label: "Situação",
              value: table.filters.status ?? "",
              options: [
                { value: "OPEN", label: "Em aberto" },
                { value: "PAID", label: "Pago ou recebido" },
                { value: "CANCELED", label: "Cancelado" },
              ],
              onChange: (v) => table.setFilter("status", v),
            },
            {
              key: "accountId",
              label: "Conta",
              value: table.filters.accountId ?? "",
              options: (lookups?.accounts ?? []).map((a) => ({ value: a.id, label: a.name })),
              onChange: (v) => table.setFilter("accountId", v),
            },
            {
              key: "costCenterId",
              label: "Centro de custo",
              value: table.filters.costCenterId ?? "",
              options: (lookups?.costCenters ?? []).map((c) => ({ value: c.id, label: c.name })),
              onChange: (v) => table.setFilter("costCenterId", v),
            },
          ]}
          hasActiveFilters={table.hasActiveFilters}
          onClear={table.reset}
          actions={
            <>
              <div className="w-48">
                <CategorySelect
                  value={table.filters.categoryId ?? ""}
                  onChange={(v) => table.setFilter("categoryId", v)}
                  allLabel="Todas as categorias"
                  placeholder="Categoria"
                />
              </div>
              <ExportMenu onExport={(f) => void exportList(f)} />
            </>
          }
        />

        <DataTable
          columns={columns}
          rowKey={(e) => e.id}
          {...table.tableProps}
          selectable={canEdit}
          bulkActions={(keys, clear) => {
            const open = rows.filter((r) => keys.includes(r.id) && r.status === "OPEN" && r.kind !== "TRANSFER" && r.approvalStatus !== "PENDING" && r.approvalStatus !== "REJECTED");
            return (
              <Button
                size="sm"
                className="gap-2"
                disabled={open.length === 0}
                onClick={() => {
                  setPaying(open);
                  clear();
                }}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Pagar selecionados ({open.length})
              </Button>
            );
          }}
          empty={{
            title: "Nenhum lançamento no filtro",
            description: "Mude o período ou os filtros, ou lance uma entrada ou saída.",
            icon: ArrowLeftRight,
            action: canEdit ? (
              <Button className="gap-2" onClick={() => setForm({ kind: "INCOME", entry: null })}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Nova entrada
              </Button>
            ) : undefined,
          }}
        />
      </div>

      {form && (
        <EntryFormSheet
          open
          onOpenChange={(o) => !o && setForm(null)}
          kind={form.kind}
          entry={form.entry}
        />
      )}
      <TransferSheet open={transferOpen} onOpenChange={setTransferOpen} />
      {paying && <PayEntrySheet open onOpenChange={(o) => !o && setPaying(null)} entries={paying} />}

      <ConfirmDialog
        open={unpaying !== null}
        onOpenChange={(o) => !o && setUnpaying(null)}
        title="Desfazer o pagamento?"
        description="O lançamento volta para “em aberto” e deixa de contar no saldo da conta."
        confirmLabel="Desfazer pagamento"
        onConfirm={async () => {
          await ledgerApi.unpayEntry(unpaying!.id);
          await invalidate();
          toast.success("Pagamento desfeito.");
        }}
      />

      <SideSheetForm
        open={canceling !== null}
        onOpenChange={(o) => !o && setCanceling(null)}
        title="Cancelar lançamento"
        description={canceling ? `${canceling.description} — ${formatCents(canceling.amountCents)}. O registro não é apagado.` : undefined}
        schema={cancelSchema}
        defaultValues={{ reason: "" }}
        onSubmit={async (v) => {
          await ledgerApi.cancelEntry(canceling!.id, v.reason);
          await invalidate();
        }}
        onSuccess={() => toast.success("Lançamento cancelado.")}
        submitLabel="Cancelar lançamento"
        width="sm"
      >
        {(f) => (
          <FormRow control={f.control} name="reason" label="Motivo">
            {(field) => <Textarea {...field} rows={3} maxLength={255} placeholder="Ex.: lançado em duplicidade" />}
          </FormRow>
        )}
      </SideSheetForm>
    </PageShell>
  );
}
