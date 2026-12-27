import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, CalendarCheck, CalendarDays, History, LayoutGrid, List, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
  DataTable,
  EmptyState,
  FilterBar,
  IconButton,
  PageShell,
  StatusBadge,
  statusProps,
  usePagedQuery,
  type DataTableColumn,
} from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { toDateInputValue } from "@/lib/format";
import { schedulesApi } from "../shared/api";
import { EVENT_STATUS, PERIODICITY_LABELS, SCHEDULES_KEY, WEEKDAYS } from "../shared/labels";
import type { ScaleEventItem } from "../shared/types";
import { CalendarView } from "./CalendarView";
import { HistorySheet } from "../shared/HistorySheet";
import { EventFormSheet } from "./EventFormSheet";

type Filter = "ministryId" | "status" | "when";

const WHEN_OPTIONS = [
  { value: "month", label: "Este mês" },
  { value: "past", label: "Últimos 60 dias" },
];

function whenRange(when: string | undefined): { from?: string; to?: string } {
  const now = new Date();
  if (when === "month") {
    return { from: toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)), to: toDateInputValue(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
  }
  if (when === "past") {
    const from = new Date(now);
    from.setDate(from.getDate() - 60);
    const to = new Date(now);
    to.setDate(to.getDate() - 1);
    return { from: toDateInputValue(from), to: toDateInputValue(to) };
  }
  return {};
}

const weekdayOf = (date: string) => WEEKDAYS[new Date(`${date}T12:00:00`).getDay()];
const br = (date: string) => date.split("-").reverse().join("/");

/** Menu "Montar escala": escolhe o ministério e abre a grade com os eventos dados. */
function MountMenu({ ministries, eventIds, label, variant = "ghost" }: { ministries: { id: string; name: string }[]; eventIds: string[]; label: string; variant?: "ghost" | "default" | "outline" }) {
  const nav = useNavigate();
  const go = (id: string) => nav(`/escalas/montar?ministerio=${id}&eventos=${eventIds.join(",")}`);
  if (ministries.length === 1) {
    return variant === "ghost" ? (
      <IconButton icon={LayoutGrid} label={label} onClick={() => go(ministries[0].id)} />
    ) : (
      <Button variant={variant} onClick={() => go(ministries[0].id)}>
        <LayoutGrid className="mr-1.5 h-4 w-4" aria-hidden="true" />
        {label}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "ghost" ? (
          <IconButton icon={LayoutGrid} label={label} />
        ) : (
          <Button variant={variant}>
            <LayoutGrid className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {label}
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {ministries.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => go(m.id)}>
            {m.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DeleteEventDialog({
  event,
  scope,
  onScopeChange,
  onClose,
  onConfirm,
}: {
  event: ScaleEventItem | null;
  scope: "this" | "series";
  onScopeChange: (s: "this" | "series") => void;
  onClose: () => void;
  onConfirm: (e: ScaleEventItem) => Promise<unknown>;
}) {
  return (
    <AlertDialog open={!!event} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Excluir "{event?.name}"?</AlertDialogTitle>
          <AlertDialogDescription>As escalas e os voluntários deste evento também serão removidos.</AlertDialogDescription>
        </AlertDialogHeader>
        {event?.seriesId && (
          <Select value={scope} onValueChange={(v) => onScopeChange(v as "this" | "series")}>
            <SelectTrigger aria-label="Escopo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="this">Só este evento</SelectItem>
              <SelectItem value="series">Este e os próximos da série</SelectItem>
            </SelectContent>
          </Select>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={() => event && onConfirm(event).finally(onClose)}
          >
            Excluir
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default function SchedulesPage() {
  const { can } = usePermissions();
  const canEdit = can("SCHEDULES", "EDIT");
  const qc = useQueryClient();
  const nav = useNavigate();
  const [view, setView] = useState<"list" | "calendar">("list");
  const [form, setForm] = useState<{ event: ScaleEventItem | null } | null>(null);
  const [history, setHistory] = useState<ScaleEventItem | null>(null);
  const [toDelete, setToDelete] = useState<ScaleEventItem | null>(null);
  const [deleteScope, setDeleteScope] = useState<"this" | "series">("this");
  const today = toDateInputValue(new Date());
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));

  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const table = usePagedQuery<ScaleEventItem, Filter>({
    queryKey: [...SCHEDULES_KEY, "events"],
    queryFn: ({ when, ...p }) => schedulesApi.events({ ...p, ...whenRange(when) }),
    filters: ["ministryId", "status", "when"],
    defaultLimit: 20,
  });
  const dayEvents = useQuery({
    queryKey: [...SCHEDULES_KEY, "events-day", day],
    queryFn: () => schedulesApi.events({ from: day, to: day, limit: 50 }),
    enabled: view === "calendar",
  });

  const remove = useMutation({
    mutationFn: (e: ScaleEventItem) => schedulesApi.deleteEvent(e.id, deleteScope),
    onSuccess: (r) => {
      toast.success(r.removed > 1 ? `${r.removed} eventos excluídos.` : "Evento excluído.");
      qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const columns: DataTableColumn<ScaleEventItem>[] = [
    {
      id: "name",
      header: "Evento",
      primary: true,
      cell: (e) => (
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate font-medium">
            {e.name}
            {e.seriesId && <Repeat className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={`Recorrente: ${e.periodicity ? PERIODICITY_LABELS[e.periodicity] : ""}`} />}
          </p>
          <p className="text-xs text-muted-foreground">
            {weekdayOf(e.date)}, {br(e.date)} às {e.time}
            {e.location ? ` · ${e.location}` : ""}
          </p>
        </div>
      ),
    },
    {
      id: "ministries",
      header: "Ministérios",
      cell: (e) =>
        e.ministries.length === 0 ? (
          <span className="text-sm text-muted-foreground">Nenhum</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {e.ministries.map((m) => (
              <Link
                key={m.ministryId}
                to={`/escalas/montar?ministerio=${m.ministryId}&eventos=${e.id}`}
                onClick={(ev) => ev.stopPropagation()}
                className="rounded-full border px-2 py-0.5 text-xs hover:bg-muted"
                title="Montar a escala deste ministério"
              >
                {m.name} · {m.filled}/{m.slots.reduce((a, s) => a + s.max, 0)}
              </Link>
            ))}
          </div>
        ),
    },
    { id: "status", header: "Situação", cell: (e) => <StatusBadge {...statusProps(EVENT_STATUS, e.status)} /> },
    {
      id: "actions",
      header: "",
      align: "right",
      cell: (e) => (
        <div className="flex justify-end">
          {e.worshipServiceId && (
            <IconButton icon={BookOpen} label="Ver o roteiro do culto" onClick={() => nav(`/cultos/roteiro?culto=${e.worshipServiceId}`)} />
          )}
          {canEdit && e.ministries.length > 0 && (
            <MountMenu ministries={e.ministries.map((m) => ({ id: m.ministryId, name: m.name }))} eventIds={[e.id]} label="Montar escala" />
          )}
          <IconButton icon={History} label="Histórico de alterações" onClick={() => setHistory(e)} />
          {canEdit && <IconButton icon={Pencil} label="Editar evento" onClick={() => setForm({ event: e })} />}
          {canEdit && (
            <IconButton
              icon={Trash2}
              label="Excluir evento"
              onClick={() => {
                setDeleteScope("this");
                setToDelete(e);
              }}
            />
          )}
        </div>
      ),
    },
  ];

  const allMinistries = (ministries.data ?? []).map((m) => ({ id: m.id, name: m.name }));

  return (
    <PageShell
      title="Escalas"
      icon={CalendarCheck}
      description="Eventos que precisam de voluntários. Monte a escala de cada ministério e notifique."
      actions={
        <>
          <ToggleGroup type="single" value={view} onValueChange={(v) => v && setView(v as "list" | "calendar")} variant="outline" size="sm">
            <ToggleGroupItem value="list" aria-label="Lista">
              <List className="h-4 w-4" aria-hidden="true" />
            </ToggleGroupItem>
            <ToggleGroupItem value="calendar" aria-label="Calendário">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            </ToggleGroupItem>
          </ToggleGroup>
          {canEdit && (
            <Button onClick={() => setForm({ event: null })}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Novo evento
            </Button>
          )}
        </>
      }
    >
      {view === "list" ? (
        <div className="space-y-4">
          <FilterBar
            search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar evento" }}
            selects={[
              {
                key: "ministryId",
                label: "Ministério",
                value: table.filters.ministryId ?? "",
                onChange: (v: string) => table.setFilter("ministryId", v),
                options: allMinistries.map((m) => ({ value: m.id, label: m.name })),
              },
              {
                key: "status",
                label: "Situação",
                value: table.filters.status ?? "",
                onChange: (v: string) => table.setFilter("status", v),
                options: [
                  { value: "EMPTY", label: "Sem escala" },
                  { value: "DRAFT", label: "Pré-escala" },
                  { value: "DONE", label: "Notificada" },
                ],
              },
              {
                key: "when",
                label: "Período",
                allLabel: "Próximos",
                value: table.filters.when ?? "",
                onChange: (v: string) => table.setFilter("when", v),
                options: WHEN_OPTIONS,
              },
            ]}
            hasActiveFilters={table.hasActiveFilters}
            onClear={table.reset}
          />
          <DataTable
            columns={columns}
            rowKey={(e) => e.id}
            empty={{
              title: "Nenhum evento",
              description: "Crie um evento avulso, recorrente ou a partir de um culto.",
              icon: CalendarCheck,
              action: canEdit ? (
                <Button onClick={() => setForm({ event: null })}>
                  <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Novo evento
                </Button>
              ) : undefined,
            }}
            selectable={canEdit}
            bulkActions={(keys, clear) => {
              const rows = (table.query.data?.items ?? []).filter((r) => keys.includes(r.id));
              const common = allMinistries.filter((m) => rows.every((r) => r.ministries.some((x) => x.ministryId === m.id)));
              return common.length ? (
                <MountMenu ministries={common} eventIds={rows.map((r) => r.id)} label={`Montar escala (${rows.length})`} variant="outline" />
              ) : (
                <span className="text-xs text-muted-foreground" onClick={clear}>
                  Os eventos marcados não têm um ministério em comum.
                </span>
              );
            }}
            {...table.tableProps}
          />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
          <CalendarView month={month} onMonthChange={setMonth} selected={day} onSelect={setDay} />
          <div className="space-y-2">
            <h2 className="text-sm font-medium">
              {weekdayOf(day)}, {br(day)}
            </h2>
            {dayEvents.isLoading ? (
              <Skeleton className="h-20" />
            ) : !dayEvents.data?.items.length ? (
              <EmptyState compact title="Nenhum evento neste dia" />
            ) : (
              dayEvents.data.items.map((e) => (
                <div key={e.id} className="flex items-center gap-2 rounded-lg border bg-card p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{e.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {e.time} · {e.ministries.map((m) => m.name).join(", ") || "Sem ministérios"}
                    </p>
                  </div>
                  <StatusBadge {...statusProps(EVENT_STATUS, e.status)} />
                  {canEdit && e.ministries.length > 0 && (
                    <MountMenu ministries={e.ministries.map((m) => ({ id: m.ministryId, name: m.name }))} eventIds={[e.id]} label="Montar escala" />
                  )}
                  <IconButton icon={History} label="Histórico de alterações" onClick={() => setHistory(e)} />
          {canEdit && <IconButton icon={Pencil} label="Editar evento" onClick={() => setForm({ event: e })} />}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {form && <EventFormSheet event={form.event} open onClose={() => setForm(null)} />}
      <HistorySheet eventId={history?.id ?? null} title={history?.name} onClose={() => setHistory(null)} />
      <DeleteEventDialog
        event={toDelete}
        scope={deleteScope}
        onScopeChange={setDeleteScope}
        onClose={() => setToDelete(null)}
        onConfirm={(e) => remove.mutateAsync(e)}
      />
    </PageShell>
  );
}
