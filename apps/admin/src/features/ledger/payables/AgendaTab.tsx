import { useQuery } from "@tanstack/react-query";
import { Ban, CalendarClock, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, List, Loader2, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  ConfirmDialog,
  DateField,
  EmptyState,
  FilterBar,
  FormRow,
  IconButton,
  SideSheetForm,
  StatusBadge,
  statusProps,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { useMemberOptions } from "@/features/members/shared/use-member-options";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ENTRY_STATUS, PayEntrySheet, entryStatusKey, ledgerApi, useInvalidateLedger, useLedgerLookups, type LedgerEntry } from "../shared";
import { ContactSelect } from "../shared";
import { PAYABLES_KEY, payablesApi, type AgendaTabKey } from "./api";
import { MONTH_NAMES, addDaysStr, monthBoundsStr, weekStart } from "./dates";

const cancelSchema = z.object({ reason: z.string().trim().min(1, "Informe o motivo.").max(255, "Máximo de 255 caracteres.") });
const postponeSchema = z.object({ dueDate: z.string().min(1, "Informe a nova data.") });

const WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

const value = (e: LedgerEntry) => (e.status === "PAID" && e.paidAmountCents != null ? e.paidAmountCents : e.amountCents);
const dayOf = (e: LedgerEntry, tab: AgendaTabKey) => (tab === "paid" ? e.paidAt : e.dueDate) ?? e.competenceDate;
const sum = (list: LedgerEntry[]) => list.reduce((s, e) => s + value(e), 0);

function Money({ e }: { e: LedgerEntry }) {
  return (
    <span className={cn("font-medium tabular-nums", e.kind === "INCOME" ? "text-emerald-700" : "text-red-700")}>
      {e.kind === "INCOME" ? "+" : "−"} {formatCents(value(e))}
    </span>
  );
}

interface Props {
  tab: AgendaTabKey;
}

/** Uma aba da agenda: lista agrupada por dia (com total por semana) ou calendário mensal. */
export function AgendaTab({ tab }: Props) {
  const { can } = usePermissions();
  const canEdit = can("FINANCIAL", "EDIT");
  const invalidate = useInvalidateLedger();
  const { data: lookups } = useLedgerLookups();
  const memberOptions = useMemberOptions();

  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [scope, setScope] = useState<"month" | "all">(tab === "overdue" ? "all" : "month");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [filters, setFilters] = useState({ accountId: "", categoryId: "", costCenterId: "", contactId: "", branchId: "", q: "" });
  const [selected, setSelected] = useState<string[]>([]);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [paying, setPaying] = useState<LedgerEntry[] | null>(null);
  const [postponing, setPostponing] = useState<LedgerEntry | null>(null);
  const [canceling, setCanceling] = useState<LedgerEntry | null>(null);
  const [unpaying, setUnpaying] = useState<LedgerEntry | null>(null);

  const range = scope === "month" || view === "calendar" ? monthBoundsStr(cursor.year, cursor.month) : { from: "", to: "" };
  const query = useQuery({
    queryKey: [...PAYABLES_KEY, "agenda", tab, range, filters],
    queryFn: () => payablesApi.agenda({ tab, ...range, ...filters }),
  });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const today = query.data?.today ?? new Date().toISOString().slice(0, 10);
  const hasFilters = Object.values(filters).some(Boolean);

  const payable = (e: LedgerEntry) => e.status === "OPEN" && e.approvalStatus !== "PENDING" && e.approvalStatus !== "REJECTED";
  const selectedEntries = items.filter((e) => selected.includes(e.id) && payable(e));
  const selectedKinds = new Set(selectedEntries.map((e) => e.kind));

  function move(delta: number) {
    const d = new Date(Date.UTC(cursor.year, cursor.month - 1 + delta, 1));
    setCursor({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 });
    setPickedDay(null);
    setSelected([]);
  }

  const weeks = useMemo(() => {
    const byWeek = new Map<string, Map<string, LedgerEntry[]>>();
    for (const e of items) {
      const day = dayOf(e, tab);
      const w = weekStart(day);
      const days = byWeek.get(w) ?? new Map<string, LedgerEntry[]>();
      days.set(day, [...(days.get(day) ?? []), e]);
      byWeek.set(w, days);
    }
    return [...byWeek.entries()]
      .sort(([a], [b]) => (tab === "paid" ? b.localeCompare(a) : a.localeCompare(b)))
      .map(([start, days]) => ({
        start,
        days: [...days.entries()].sort(([a], [b]) => (tab === "paid" ? b.localeCompare(a) : a.localeCompare(b))),
        all: [...days.values()].flat(),
      }));
  }, [items, tab]);

  function Row({ e }: { e: LedgerEntry }) {
    const key = entryStatusKey(e, today);
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-2.5 first:border-t-0">
        {canEdit && tab !== "paid" && (
          <Checkbox
            checked={selected.includes(e.id)}
            disabled={!payable(e)}
            aria-label={`Selecionar ${e.description}`}
            onCheckedChange={(c) => setSelected((s) => (c ? [...s, e.id] : s.filter((x) => x !== e.id)))}
          />
        )}
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate text-sm font-medium">{e.description}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[e.contactName, e.categoryName, e.accountName, e.installmentNumber ? `parcela ${e.installmentNumber}/${e.installmentTotal}` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {e.status === "OPEN" && e.approvalStatus === "REJECTED" ? (
          <StatusBadge label="Rejeitada" tone="danger" icon={Ban} />
        ) : (
          <StatusBadge {...statusProps(ENTRY_STATUS, key)} />
        )}
        <Money e={e} />
        {canEdit && (
          <span className="flex">
            {payable(e) && <IconButton icon={CheckCircle2} label={e.kind === "INCOME" ? "Receber" : "Pagar"} onClick={() => setPaying([e])} />}
            {e.status === "OPEN" && <IconButton icon={CalendarClock} label="Adiar vencimento" onClick={() => setPostponing(e)} />}
            {e.status === "PAID" && !e.reconciled && <IconButton icon={Undo2} label="Desfazer pagamento" onClick={() => setUnpaying(e)} />}
            {e.status === "OPEN" && !e.reconciled && <IconButton icon={Ban} label="Cancelar" onClick={() => setCanceling(e)} />}
          </span>
        )}
      </div>
    );
  }

  function DayBlock({ day, list }: { day: string; list: LedgerEntry[] }) {
    return (
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex items-center justify-between bg-muted/40 px-3 py-1.5 text-sm">
          <span className={cn("font-medium", tab !== "paid" && day < today && "text-red-700")}>
            {formatDate(day, "long")}
            {day === today && <span className="ml-2 text-xs text-primary">hoje</span>}
          </span>
          <span className="tabular-nums text-muted-foreground">{formatCents(sum(list))}</span>
        </div>
        {list.map((e) => (
          <Row key={e.id} e={e} />
        ))}
      </div>
    );
  }

  function Calendar() {
    const { from, to } = monthBoundsStr(cursor.year, cursor.month);
    const lead = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7;
    const total = Number(to.slice(8));
    const byDay = new Map<string, LedgerEntry[]>();
    for (const e of items) byDay.set(dayOf(e, tab), [...(byDay.get(dayOf(e, tab)) ?? []), e]);
    const cells = [...Array<null>(lead).fill(null), ...Array.from({ length: total }, (_, i) => addDaysStr(from, i))];
    const picked = pickedDay ? (byDay.get(pickedDay) ?? []) : [];
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
          {WEEKDAYS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((day, i) => {
            if (!day) return <span key={`b${i}`} />;
            const list = byDay.get(day) ?? [];
            return (
              <button
                key={day}
                type="button"
                onClick={() => setPickedDay(day === pickedDay ? null : day)}
                aria-label={`${formatDate(day, "long")}: ${list.length} lançamento(s)`}
                className={cn(
                  "flex min-h-14 flex-col items-start rounded-md border p-1 text-left text-xs transition-colors hover:bg-accent sm:min-h-20 sm:p-2",
                  day === today && "border-primary",
                  day === pickedDay && "bg-accent",
                )}
              >
                <span className="font-medium">{Number(day.slice(8))}</span>
                {list.length > 0 && (
                  <>
                    <span className={cn("mt-auto w-full truncate font-medium tabular-nums", tab === "receivable" ? "text-emerald-700" : "text-red-700")}>
                      <span className="hidden sm:inline">{formatCents(sum(list))}</span>
                      <span className="sm:hidden">{list.length}</span>
                    </span>
                    <span className="hidden text-muted-foreground sm:block">{list.length} lanç.</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
        {pickedDay && (
          <div className="space-y-2">
            {picked.length ? <DayBlock day={pickedDay} list={picked} /> : <p className="text-sm text-muted-foreground">Nada em {formatDate(pickedDay)}.</p>}
          </div>
        )}
      </div>
    );
  }

  const label = tab === "paid" ? "Pagos recentes" : tab === "overdue" ? "Vencidos" : tab === "receivable" ? "A receber" : "A pagar";

  return (
    <div className="space-y-4">
      <FilterBar
        search={{ value: filters.q, onChange: (q) => setFilters((f) => ({ ...f, q })), placeholder: "Buscar descrição ou fornecedor" }}
        selects={[
          {
            key: "accountId",
            label: "Conta",
            value: filters.accountId,
            options: (lookups?.accounts ?? []).map((a) => ({ value: a.id, label: a.name })),
            onChange: (accountId) => setFilters((f) => ({ ...f, accountId })),
          },
          {
            key: "costCenterId",
            label: "Centro de custo",
            value: filters.costCenterId,
            options: (lookups?.costCenters ?? []).map((c) => ({ value: c.id, label: c.name })),
            onChange: (costCenterId) => setFilters((f) => ({ ...f, costCenterId })),
          },
          {
            key: "categoryId",
            label: "Categoria",
            value: filters.categoryId,
            options: (lookups?.categories ?? []).flatMap((c) =>
              c.children.length ? c.children.map((x) => ({ value: x.id, label: `${c.name} · ${x.name}` })) : [{ value: c.id, label: c.name }],
            ),
            onChange: (categoryId) => setFilters((f) => ({ ...f, categoryId })),
          },
          ...(memberOptions.branches.length > 1
            ? [
                {
                  key: "branchId",
                  label: "Filial",
                  value: filters.branchId,
                  options: memberOptions.branches.map((b) => ({ value: b.id, label: b.name })),
                  onChange: (branchId: string) => setFilters((f) => ({ ...f, branchId })),
                },
              ]
            : []),
        ]}
        hasActiveFilters={hasFilters}
        onClear={() => setFilters({ accountId: "", categoryId: "", costCenterId: "", contactId: "", branchId: "", q: "" })}
        actions={
          <div className="flex items-center gap-1">
            <IconButton icon={List} label="Ver em lista" variant={view === "list" ? "secondary" : "ghost"} onClick={() => setView("list")} />
            <IconButton icon={CalendarDays} label="Ver em calendário" variant={view === "calendar" ? "secondary" : "ghost"} onClick={() => setView("calendar")} />
          </div>
        }
      >
        <div className="w-full sm:w-56">
          <ContactSelect
            value={filters.contactId}
            onChange={(contactId) => setFilters((f) => ({ ...f, contactId }))}
            allowCreate={false}
            placeholder="Fornecedor"
          />
        </div>
      </FilterBar>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(scope === "month" || view === "calendar") && (
            <>
              <IconButton icon={ChevronLeft} label="Mês anterior" variant="outline" onClick={() => move(-1)} />
              <span className="min-w-36 text-center text-sm font-medium">
                {MONTH_NAMES[cursor.month - 1].replace(/^./, (c) => c.toUpperCase())} de {cursor.year}
              </span>
              <IconButton icon={ChevronRight} label="Próximo mês" variant="outline" onClick={() => move(1)} />
            </>
          )}
          {view === "list" && tab !== "overdue" && (
            <Button variant="ghost" size="sm" onClick={() => setScope(scope === "month" ? "all" : "month")}>
              {scope === "month" ? (tab === "paid" ? "Últimos 30 dias" : "Ver tudo em aberto") : "Ver por mês"}
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {label}: <strong className="tabular-nums text-foreground">{formatCents(query.data?.totalCents ?? 0)}</strong> em {query.data?.count ?? 0} lançamento(s)
        </p>
      </div>

      {canEdit && selectedEntries.length > 0 && (
        <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-2 shadow-md">
          <span className="text-sm">
            {selectedEntries.length} selecionado(s) · {formatCents(sum(selectedEntries))}
          </span>
          <span className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
              Limpar
            </Button>
            <Button size="sm" className="gap-2" disabled={selectedKinds.size > 1} onClick={() => setPaying(selectedEntries)}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {selectedKinds.has("INCOME") ? "Receber" : "Pagar"} em lote
            </Button>
          </span>
        </div>
      )}

      {query.isLoading ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando" />
        </div>
      ) : query.isError ? (
        <EmptyState title="Não foi possível carregar a agenda" description={getApiErrorMessage(query.error)} />
      ) : view === "calendar" ? (
        <Calendar />
      ) : items.length === 0 ? (
        <EmptyState
          title={tab === "overdue" ? "Nada vencido" : "Nada por aqui"}
          description={tab === "overdue" ? "Tudo em dia." : "Mude o mês ou os filtros, ou lance em Lançamentos."}
          icon={CalendarClock}
        />
      ) : (
        <div className="space-y-5">
          {weeks.map((w) => (
            <section key={w.start} className="space-y-2">
              <h3 className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <span>
                  Semana de {formatDate(w.start, "dayMonth")} a {formatDate(addDaysStr(w.start, 6), "dayMonth")}
                </span>
                <span className="tabular-nums">{formatCents(sum(w.all))}</span>
              </h3>
              {w.days.map(([day, list]) => (
                <DayBlock key={day} day={day} list={list} />
              ))}
            </section>
          ))}
          {query.data?.truncated && <p className="text-center text-xs text-muted-foreground">Mostrando os primeiros 500. Refine o filtro.</p>}
        </div>
      )}

      {paying && (
        <PayEntrySheet
          open
          onOpenChange={(o) => !o && setPaying(null)}
          entries={paying}
          onDone={() => {
            setSelected([]);
            void invalidate();
          }}
        />
      )}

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
        open={postponing !== null}
        onOpenChange={(o) => !o && setPostponing(null)}
        title="Adiar vencimento"
        description={postponing ? `${postponing.description} — vence em ${formatDate(postponing.dueDate)}.` : undefined}
        schema={postponeSchema}
        defaultValues={{ dueDate: postponing?.dueDate ?? "" }}
        onSubmit={async (v) => {
          await ledgerApi.updateEntry(postponing!.id, { dueDate: v.dueDate });
          await invalidate();
        }}
        onSuccess={() => toast.success("Vencimento alterado.")}
        submitLabel="Salvar"
        width="sm"
      >
        {(f) => (
          <FormRow control={f.control} name="dueDate" label="Novo vencimento">
            {(field) => <DateField {...field} className="sm:w-full" />}
          </FormRow>
        )}
      </SideSheetForm>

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
    </div>
  );
}
