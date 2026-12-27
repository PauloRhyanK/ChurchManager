import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, Ban, CheckCheck, FilePlus2, Link2, Scale, Undo2, Upload, Wand2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DateField, EmptyState, IconButton, PageShell, StatGrid, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AccountSelect, useInvalidateLedger, useLedgerLookups } from "../shared";
import { RECON_KEY, reconciliationApi, type BankLineStatus, type ReconEntry, type ReconLine } from "./api";
import { CreateEntrySheet } from "./CreateEntrySheet";
import { ImportSheet } from "./ImportSheet";

const STATUS_FILTERS: { value: BankLineStatus | "ALL"; label: string }[] = [
  { value: "PENDING", label: "Pendentes" },
  { value: "MATCHED", label: "Conciliadas" },
  { value: "IGNORED", label: "Ignoradas" },
  { value: "ALL", label: "Todas" },
];

const money = (c: number) => (
  <span className={cn("whitespace-nowrap font-semibold tabular-nums", c >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>
    {c >= 0 ? "+" : "−"} {formatCents(Math.abs(c))}
  </span>
);

function LineRow({
  line,
  entry,
  selected,
  canEdit,
  busy,
  onSelect,
  onAccept,
  onCreate,
  onIgnore,
  onUndo,
}: {
  line: ReconLine;
  entry: ReconEntry | undefined;
  selected: boolean;
  canEdit: boolean;
  busy: boolean;
  onSelect: () => void;
  onAccept: () => void;
  onCreate: () => void;
  onIgnore: () => void;
  onUndo: () => void;
}) {
  const pending = line.status === "PENDING";
  return (
    <li
      className={cn(
        "flex flex-col gap-2 border-b p-3 last:border-b-0 sm:flex-row sm:items-center",
        pending && "cursor-pointer hover:bg-muted/40",
        selected && "bg-primary/5 ring-1 ring-inset ring-primary/40",
      )}
      onClick={pending ? onSelect : undefined}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {line.amountCents >= 0 ? <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
          {formatDate(line.postedAt)}
          {line.status === "MATCHED" && <StatusBadge label="Conciliada" tone="success" icon={CheckCheck} />}
          {line.status === "IGNORED" && <StatusBadge label="Ignorada" tone="neutral" icon={Ban} />}
        </div>
        <p className="truncate text-sm font-medium" title={line.memo ?? undefined}>
          {line.memo ?? "Sem descrição"}
        </p>
        {line.status === "MATCHED" && line.matchedEntry && (
          <p className="truncate text-xs text-muted-foreground">↔ {line.matchedEntry.description}</p>
        )}
        {pending && line.suggestion && entry && (
          <p className="truncate text-xs text-primary">
            <Wand2 className="mr-1 inline h-3 w-3" aria-hidden="true" />
            Sugestão: {entry.description} ({formatDate(entry.date)})
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-1 sm:justify-end" onClick={(e) => e.stopPropagation()}>
        {money(line.amountCents)}
        {canEdit && (
          <div className="flex">
            {pending && line.suggestion && <IconButton icon={CheckCheck} label="Aceitar sugestão" disabled={busy} onClick={onAccept} />}
            {pending && <IconButton icon={FilePlus2} label="Criar lançamento desta linha" disabled={busy} onClick={onCreate} />}
            {pending && <IconButton icon={Ban} label="Ignorar linha" disabled={busy} onClick={onIgnore} />}
            {!pending && <IconButton icon={Undo2} label="Desfazer" disabled={busy} onClick={onUndo} />}
          </div>
        )}
      </div>
    </li>
  );
}

export default function ReconciliationPage() {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const invalidate = useInvalidateLedger();
  const { data: lookups, isLoading: loadingLookups } = useLedgerLookups();
  const [accountId, setAccountId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<BankLineStatus | "ALL">("PENDING");
  const [selected, setSelected] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState<ReconLine | null>(null);

  const bankAccounts = lookups?.accounts ?? [];
  const activeAccount = accountId || bankAccounts.find((a) => a.kind === "BANK")?.id || bankAccounts[0]?.id || "";

  const ws = useQuery({
    queryKey: [...RECON_KEY, "workspace", activeAccount, from, to],
    queryFn: () => reconciliationApi.workspace({ accountId: activeAccount, from, to }),
    enabled: !!activeAccount,
  });
  const data = ws.data;
  const entryById = useMemo(() => new Map((data?.entries ?? []).map((e) => [e.id, e])), [data]);
  const selectedLine = data?.lines.find((l) => l.id === selected && l.status === "PENDING") ?? null;
  const lines = (data?.lines ?? []).filter((l) => status === "ALL" || l.status === status);
  const suggestions = (data?.lines ?? []).filter((l) => l.status === "PENDING" && l.suggestion);

  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => invalidate(),
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  const act = (fn: () => Promise<unknown>, ok?: string) =>
    run.mutate(async () => {
      await fn();
      if (ok) toast.success(ok);
    });

  async function acceptAll() {
    const r = await reconciliationApi.acceptSuggestions(suggestions.map((l) => ({ lineId: l.id, entryId: l.suggestion!.entryId })));
    toast[r.failed.length ? "warning" : "success"](
      `${r.matched} conciliada(s)${r.failed.length ? `; ${r.failed.length} não deram certo: ${r.failed[0].message}` : "."}`,
    );
  }

  // Lançamentos do lado direito: os de mesmo sinal da linha escolhida primeiro.
  const entries = useMemo(() => {
    const list = data?.entries ?? [];
    if (!selectedLine) return list;
    const sign = Math.sign(selectedLine.amountCents);
    return [...list].sort((a, b) => {
      const sa = Math.sign(a.signedCents) === sign ? 0 : 1;
      const sb = Math.sign(b.signedCents) === sign ? 0 : 1;
      if (sa !== sb) return sa - sb;
      const ea = a.signedCents === selectedLine.amountCents ? 0 : 1;
      const eb = b.signedCents === selectedLine.amountCents ? 0 : 1;
      return ea - eb || a.date.localeCompare(b.date);
    });
  }, [data, selectedLine]);

  const diff = data?.summary.differenceCents ?? 0;

  return (
    <PageShell
      title="Conciliação bancária"
      icon={Scale}
      description="Confira o extrato do banco com os lançamentos da conta."
      actions={
        canEdit && (
          <>
            {suggestions.length > 0 && (
              <Button variant="secondary" size="sm" className="gap-2" onClick={() => act(acceptAll)} disabled={run.isPending}>
                <Wand2 className="h-4 w-4" aria-hidden="true" />
                Aceitar {suggestions.length} sugest{suggestions.length === 1 ? "ão" : "ões"}
              </Button>
            )}
            <Button size="sm" className="gap-2" onClick={() => setImporting(true)}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              Importar extrato
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-64">
          <AccountSelect value={activeAccount} onChange={(id) => { setAccountId(id); setSelected(null); }} />
        </div>
        <div className="flex items-center gap-2">
          <DateField aria-label="De" value={from || data?.from} onChange={setFrom} className="w-40" />
          <span className="text-muted-foreground">a</span>
          <DateField aria-label="Até" value={to || data?.to} onChange={setTo} className="w-40" />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as BankLineStatus | "ALL")}>
          <SelectTrigger className="w-40" aria-label="Situação das linhas">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_FILTERS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <StatGrid
        columns={2}
        className="xl:grid-cols-4"
        loading={loadingLookups || ws.isLoading}
        items={[
          { title: "Movimento do extrato", value: formatCents(data?.summary.statementCents ?? 0), icon: Upload, hint: "Créditos menos débitos das linhas importadas no período." },
          { title: "Movimento no sistema", value: formatCents(data?.summary.systemCents ?? 0), icon: Scale, hint: "Lançamentos pagos da conta no mesmo período." },
          {
            title: "Diferença",
            value: formatCents(diff),
            icon: diff === 0 ? CheckCheck : Ban,
            changeType: diff === 0 ? "positive" : "negative",
            change: diff === 0 ? "Extrato e sistema batem" : "Extrato menos sistema",
            iconColor: diff === 0 ? undefined : "bg-red-100 text-red-600",
          },
          {
            title: "Saldo no sistema",
            value: formatCents(data?.summary.systemBalanceCents ?? 0),
            icon: Link2,
            change: data ? `${data.summary.pending} pendente(s) · ${data.summary.matched} conciliada(s)` : undefined,
            hint: "Saldo da conta ao fim do período.",
          },
        ]}
      />

      {loadingLookups ? (
        <Skeleton className="h-64 w-full" />
      ) : !activeAccount ? (
        <EmptyState title="Cadastre uma conta" description="Crie uma conta bancária em Contas e caixas para importar o extrato." />
      ) : ws.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : !data || data.lines.length === 0 ? (
        <EmptyState
          title="Nenhum extrato neste período"
          description="Importe o arquivo OFX ou CSV do banco para começar a conciliar."
          icon={Upload}
          action={canEdit ? <Button onClick={() => setImporting(true)}>Importar extrato</Button> : undefined}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="overflow-hidden">
            <div className="border-b px-3 py-2 text-sm font-semibold">Extrato do banco ({lines.length})</div>
            {lines.length === 0 ? (
              <EmptyState compact title="Nada nesta situação" icon={CheckCheck} />
            ) : (
              <ul className="max-h-[70vh] overflow-y-auto">
                {lines.map((l) => (
                  <LineRow
                    key={l.id}
                    line={l}
                    entry={l.suggestion ? entryById.get(l.suggestion.entryId) : undefined}
                    selected={l.id === selected}
                    canEdit={canEdit}
                    busy={run.isPending}
                    onSelect={() => setSelected(l.id === selected ? null : l.id)}
                    onAccept={() => act(() => reconciliationApi.match(l.id, l.suggestion!.entryId), "Conciliada.")}
                    onCreate={() => setCreating(l)}
                    onIgnore={() => act(() => reconciliationApi.ignore(l.id))}
                    onUndo={() => act(() => reconciliationApi.undo(l.id), "Conciliação desfeita.")}
                  />
                ))}
              </ul>
            )}
          </Card>
          <Card className="overflow-hidden">
            <div className="border-b px-3 py-2 text-sm font-semibold">
              Lançamentos da conta (±{data.windowDays} dias) · {entries.length}
              {selectedLine && <span className="ml-2 font-normal text-muted-foreground">toque no ícone para conciliar com a linha escolhida</span>}
            </div>
            {entries.length === 0 ? (
              <EmptyState compact title="Sem lançamentos livres" description="Todos já estão conciliados ou não há lançamentos no período." />
            ) : (
              <ul className="max-h-[70vh] overflow-y-auto">
                {entries.map((e) => {
                  const compatible = !!selectedLine && Math.sign(e.signedCents) === Math.sign(selectedLine.amountCents);
                  const exact = !!selectedLine && e.signedCents === selectedLine.amountCents;
                  return (
                    <li key={e.id} className={cn("flex items-center gap-2 border-b p-3 last:border-b-0", selectedLine && !compatible && "opacity-40")}>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {formatDate(e.date)}
                          {e.status === "OPEN" && <StatusBadge label="Em aberto" tone="warning" />}
                          {exact && <StatusBadge label="Mesmo valor" tone="success" />}
                        </div>
                        <p className="truncate text-sm font-medium">{e.description}</p>
                        <p className="truncate text-xs text-muted-foreground">{[e.categoryName, e.contactName].filter(Boolean).join(" · ") || "—"}</p>
                      </div>
                      {money(e.signedCents)}
                      {canEdit && (
                        <IconButton
                          icon={Link2}
                          label={selectedLine ? "Conciliar com a linha escolhida" : "Escolha uma linha do extrato"}
                          disabled={!compatible || run.isPending}
                          onClick={() => act(() => reconciliationApi.match(selectedLine!.id, e.id), "Conciliada.")}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}

      <ImportSheet
        open={importing}
        onOpenChange={setImporting}
        accountId={activeAccount}
        onImported={(r, acc) => {
          setAccountId(acc);
          if (r.periodStart) setFrom(r.periodStart);
          if (r.periodEnd) setTo(r.periodEnd);
        }}
      />
      <CreateEntrySheet line={creating} onOpenChange={(o) => !o && setCreating(null)} />
    </PageShell>
  );
}
