import { useQuery } from "@tanstack/react-query";
import { ArchiveRestore, Archive, ArrowLeftRight, Banknote, Landmark, Pencil, PiggyBank, Plus, Wallet, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import {
  DataTable,
  DateField,
  EmptyState,
  FormRow,
  IconButton,
  MoneyInput,
  PageShell,
  PeriodFilter,
  SideSheetForm,
  StatGrid,
  type DataTableColumn,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate, monthRange, toDateInputValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  ACCOUNT_KIND_LABELS,
  LEDGER_KEY,
  TransferSheet,
  ledgerApi,
  useInvalidateLedger,
  type LedgerAccount,
  type LedgerAccountKind,
  type LedgerStatementLine,
} from "../shared";

const KIND_ICONS: Record<LedgerAccountKind, LucideIcon> = { BANK: Landmark, CASH: Banknote, GATEWAY: Wallet, INVESTMENT: PiggyBank };

const schema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(120, "Máximo de 120 caracteres."),
  kind: z.enum(["BANK", "CASH", "GATEWAY", "INVESTMENT"]),
  bankName: z.string().max(120),
  agency: z.string().max(20),
  accountNumber: z.string().max(32),
  pixKey: z.string().max(140),
  openingBalanceCents: z.number({ invalid_type_error: "Informe o saldo inicial.", required_error: "Informe o saldo inicial." }).int(),
  openingBalanceDate: z.string().min(1, "Informe a data do saldo inicial."),
  isDefault: z.boolean(),
});
type Values = z.infer<typeof schema>;

function AccountSheet({ account, open, onClose }: { account: LedgerAccount | null; open: boolean; onClose: () => void }) {
  const invalidate = useInvalidateLedger();
  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={account ? "Editar conta" : "Nova conta ou caixa"}
      schema={schema}
      defaultValues={{
        name: account?.name ?? "",
        kind: account?.kind ?? "BANK",
        bankName: account?.bankName ?? "",
        agency: account?.agency ?? "",
        accountNumber: account?.accountNumber ?? "",
        pixKey: account?.pixKey ?? "",
        openingBalanceCents: account?.openingBalanceCents ?? (0 as number),
        openingBalanceDate: account?.openingBalanceDate ?? toDateInputValue(new Date()),
        isDefault: account?.isDefault ?? false,
      }}
      onSubmit={async (v) => {
        const body = {
          name: v.name,
          kind: v.kind,
          bankName: v.bankName.trim() || null,
          agency: v.agency.trim() || null,
          accountNumber: v.accountNumber.trim() || null,
          pixKey: v.pixKey.trim() || null,
          openingBalanceCents: v.openingBalanceCents,
          openingBalanceDate: v.openingBalanceDate,
          isDefault: v.isDefault,
        };
        if (account) await ledgerApi.updateAccount(account.id, body);
        else await ledgerApi.createAccount(body);
        await invalidate();
      }}
      onSuccess={() => toast.success(account ? "Conta atualizada." : "Conta criada.")}
    >
      {(form) => {
        const kind = form.watch("kind");
        return (
          <>
            <FormRow control={form.control} name="name" label="Nome">
              {(f) => <Input {...f} maxLength={120} placeholder="Ex.: Banco do Brasil ou Caixa do culto" />}
            </FormRow>
            <FormRow control={form.control} name="kind" label="Tipo">
              {(f) => (
                <Select value={f.value} onValueChange={f.onChange}>
                  <SelectTrigger aria-label="Tipo">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(ACCOUNT_KIND_LABELS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormRow>
            {kind !== "CASH" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <FormRow control={form.control} name="bankName" label="Banco" className="sm:col-span-3">
                  {(f) => <Input {...f} maxLength={120} />}
                </FormRow>
                <FormRow control={form.control} name="agency" label="Agência">
                  {(f) => <Input {...f} maxLength={20} />}
                </FormRow>
                <FormRow control={form.control} name="accountNumber" label="Conta" className="sm:col-span-2">
                  {(f) => <Input {...f} maxLength={32} />}
                </FormRow>
                <FormRow control={form.control} name="pixKey" label="Chave Pix" className="sm:col-span-3">
                  {(f) => <Input {...f} maxLength={140} />}
                </FormRow>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <FormRow control={form.control} name="openingBalanceCents" label="Saldo inicial">
                {(f) => <MoneyInput {...f} value={f.value as number | null} allowNegative />}
              </FormRow>
              <FormRow control={form.control} name="openingBalanceDate" label="Em">
                {(f) => <DateField {...f} className="sm:w-full" />}
              </FormRow>
            </div>
            <FormRow control={form.control} name="isDefault" label="Conta padrão">
              {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} aria-label="Conta padrão" />}
            </FormRow>
          </>
        );
      }}
    </SideSheetForm>
  );
}

export default function AccountsPage() {
  const { can } = usePermissions();
  const canAdmin = can("FINANCIAL_ADMIN", "EDIT");
  const canEdit = can("FINANCIAL", "EDIT");
  const invalidate = useInvalidateLedger();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("conta") ?? "";
  const [period, setPeriod] = useState(monthRange(0));
  const [editing, setEditing] = useState<LedgerAccount | "new" | null>(null);
  const [transferFrom, setTransferFrom] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const accounts = useQuery({ queryKey: [...LEDGER_KEY, "accounts", showArchived], queryFn: () => ledgerApi.accounts(showArchived) });
  const items = accounts.data?.items ?? [];
  const selected = items.find((a) => a.id === selectedId) ?? null;

  const statement = useQuery({
    queryKey: [...LEDGER_KEY, "statement", selectedId, period.from, period.to],
    queryFn: () => ledgerApi.statement(selectedId, period),
    enabled: !!selectedId,
  });

  async function toggleArchive(a: LedgerAccount) {
    try {
      if (a.archived) await ledgerApi.restoreAccount(a.id);
      else await ledgerApi.archiveAccount(a.id);
      await invalidate();
      toast.success(a.archived ? "Conta restaurada." : "Conta arquivada. Ela some dos seletores e continua nos relatórios.");
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  const columns: DataTableColumn<LedgerStatementLine>[] = [
    { id: "date", header: "Data", cell: (l) => formatDate(l.date), className: "whitespace-nowrap" },
    {
      id: "description",
      header: "Descrição",
      primary: true,
      cell: (l) => (
        <span className="flex flex-col">
          <span className="font-medium">{l.description}</span>
          <span className="text-xs text-muted-foreground">
            {l.kind === "TRANSFER" ? `Transferência ${l.amountCents < 0 ? "para" : "de"} ${l.counterpartAccountName ?? ""}` : (l.categoryName ?? "")}
          </span>
        </span>
      ),
    },
    {
      id: "amount",
      header: "Valor",
      align: "right",
      cell: (l) => (
        <span className={cn("font-medium tabular-nums", l.amountCents >= 0 ? "text-emerald-700" : "text-red-700")}>
          {l.amountCents >= 0 ? "+" : "−"} {formatCents(Math.abs(l.amountCents))}
        </span>
      ),
    },
    { id: "balance", header: "Saldo", align: "right", cell: (l) => <span className="tabular-nums">{formatCents(l.balanceCents)}</span> },
  ];

  return (
    <PageShell
      title="Contas e caixas"
      icon={Landmark}
      description="Saldos e extrato de cada conta."
      actions={
        <>
          {canEdit && (
            <Button variant="outline" className="gap-2" onClick={() => setTransferFrom(selectedId)}>
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> Transferir
            </Button>
          )}
          {canAdmin && (
            <Button className="gap-2" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nova conta
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        <StatGrid
          columns={3}
          loading={accounts.isLoading}
          items={[
            { title: "Saldo total", value: formatCents(accounts.data?.totalCents ?? 0), icon: Wallet },
            { title: "Contas ativas", value: String(items.filter((a) => a.active && !a.archived).length), icon: Landmark },
          ]}
        />

        {accounts.isLoading ? null : items.length === 0 ? (
          <EmptyState
            title="Nenhuma conta ainda"
            description="Cadastre a conta do banco e o caixa em espécie para começar a lançar."
            icon={Landmark}
            action={
              canAdmin ? (
                <Button className="gap-2" onClick={() => setEditing("new")}>
                  <Plus className="h-4 w-4" aria-hidden="true" /> Nova conta
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((a) => {
              const Icon = KIND_ICONS[a.kind];
              const active = a.id === selectedId;
              return (
                <Card
                  key={a.id}
                  className={cn("cursor-pointer transition-shadow hover:shadow-md", active && "ring-2 ring-primary", a.archived && "opacity-60")}
                  onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set("conta", a.id); return n; }, { replace: true })}
                >
                  <CardContent className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate font-medium">{a.name}</span>
                      </span>
                      {canAdmin && (
                        <span className="flex shrink-0" onClick={(e) => e.stopPropagation()}>
                          <IconButton icon={Pencil} label="Editar conta" onClick={() => setEditing(a)} />
                          <IconButton icon={a.archived ? ArchiveRestore : Archive} label={a.archived ? "Restaurar conta" : "Arquivar conta"} onClick={() => void toggleArchive(a)} />
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {ACCOUNT_KIND_LABELS[a.kind]}
                      {a.isDefault && " · padrão"}
                      {a.archived && " · arquivada"}
                    </p>
                    <p className={cn("text-2xl font-semibold tabular-nums", a.balanceCents < 0 && "text-red-700")}>{formatCents(a.balanceCents)}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
        {canAdmin && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Switch id="show-archived" checked={showArchived} onCheckedChange={setShowArchived} />
            <label htmlFor="show-archived">Mostrar contas arquivadas</label>
          </div>
        )}

        {selected && (
          <section className="space-y-3" aria-label={`Extrato de ${selected.name}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Extrato · {selected.name}</h2>
              <PeriodFilter value={period} onChange={setPeriod} />
            </div>
            {statement.data && (
              <StatGrid
                columns={4}
                items={[
                  { title: "Saldo inicial", value: formatCents(statement.data.openingCents), icon: Wallet },
                  { title: "Entradas", value: formatCents(statement.data.incomeCents), icon: Plus, iconColor: "text-emerald-600" },
                  { title: "Saídas", value: formatCents(statement.data.expenseCents), icon: ArrowLeftRight, iconColor: "text-red-600" },
                  { title: "Saldo final", value: formatCents(statement.data.closingCents), icon: Landmark },
                ]}
              />
            )}
            <DataTable
              columns={columns}
              rowKey={(l) => `${l.entryId}-${l.balanceCents}`}
              data={statement.data?.lines}
              isLoading={statement.isLoading}
              error={statement.error}
              onRetry={() => void statement.refetch()}
              empty={{ title: "Sem movimento no período", icon: Wallet }}
            />
          </section>
        )}
      </div>

      <AccountSheet account={editing === "new" ? null : editing} open={editing !== null} onClose={() => setEditing(null)} />
      <TransferSheet open={transferFrom !== null} onOpenChange={(o) => !o && setTransferFrom(null)} fromAccountId={transferFrom ?? undefined} />
    </PageShell>
  );
}
