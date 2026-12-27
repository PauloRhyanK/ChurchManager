import { CalendarDays, KanbanSquare, List, Plus, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { FilterBar, PageShell, type FilterSelectConfig } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useMediaAccess } from "../access";
import { TASK_FILTERS, type TaskFilter } from "./api";
import { DUE_STATE } from "./labels";
import { NewTaskSheet } from "./NewTaskSheet";
import { TASKS_PATH, useOpenTask } from "./paths";
import { useTaskOptions } from "./use-task-options";

type View = "board" | "list" | "calendar";

const VIEWS: { view: View; label: string; path: string; icon: LucideIcon }[] = [
  { view: "board", label: "Quadro", path: TASKS_PATH, icon: KanbanSquare },
  { view: "list", label: "Lista", path: `${TASKS_PATH}/lista`, icon: List },
  { view: "calendar", label: "Calendário", path: `${TASKS_PATH}/calendario`, icon: CalendarDays },
];

export interface TaskFiltersState {
  search: string;
  filters: Record<TaskFilter, string>;
  setSearch: (q: string) => void;
  setFilter: (name: TaskFilter, value: string) => void;
  reset: () => void;
  hasActiveFilters: boolean;
}

/** Casca das três visões: título, alternador Quadro · Lista · Calendário e "Nova demanda". */
export function TasksShell({ view, children }: { view: View; children: ReactNode }) {
  const { isTeam, isAdmin } = useMediaAccess();
  const openTask = useOpenTask();
  const [creating, setCreating] = useState(false);
  return (
    <PageShell
      title="Demandas"
      icon={KanbanSquare}
      actions={
        <>
          <ViewSwitch view={view} />
          {(isTeam || isAdmin) && (
            <Button type="button" onClick={() => setCreating(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Nova demanda
            </Button>
          )}
        </>
      }
    >
      {children}
      <NewTaskSheet open={creating} onOpenChange={setCreating} onCreated={openTask} />
    </PageShell>
  );
}

/** Trocar de visão leva junto os filtros que as visões têm em comum. */
function ViewSwitch({ view }: { view: View }) {
  const { search } = useLocation();
  const from = new URLSearchParams(search);
  const shared = new URLSearchParams();
  for (const name of ["q", ...TASK_FILTERS]) {
    const value = from.get(name);
    if (value) shared.set(name, value);
  }
  return (
    <nav aria-label="Visão das demandas" className="flex rounded-lg border bg-card p-0.5">
      {VIEWS.map(({ view: target, label, path, icon: Icon }) => (
        <Tooltip key={target}>
          <TooltipTrigger asChild>
            <Link
              to={{ pathname: path, search: shared.toString() }}
              aria-label={label}
              aria-current={target === view ? "page" : undefined}
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:text-foreground",
                target === view && "bg-primary/10 text-primary",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </Link>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
    </nav>
  );
}

/** Busca e filtros do quadro e da lista. "Só as minhas" fica ligada e travada para quem só vê as próprias. */
export function TasksToolbar({ state, extraSelects = [], children }: { state: TaskFiltersState; extraSelects?: FilterSelectConfig[]; children?: ReactNode }) {
  const { isTeam, isAdmin } = useMediaAccess();
  const { team, ministries, pieceTypes } = useTaskOptions();
  const { filters, setFilter } = state;
  const onlyMine = !isTeam && !isAdmin;
  const mine = onlyMine || filters.assigneeId === "me";

  const select = (key: TaskFilter, label: string, allLabel: string, options: { value: string; label: string }[] | null) =>
    options ? [{ key, label, allLabel, options, value: filters[key], onChange: (v: string) => setFilter(key, v) }] : [];

  return (
    <FilterBar
      search={{ value: state.search, onChange: state.setSearch, placeholder: "Buscar demanda" }}
      selects={[
        ...extraSelects,
        ...(mine ? [] : select("assigneeId", "Responsável", "Todos os responsáveis", team)),
        ...select("ministryId", "Ministério", "Todos os ministérios", ministries),
        ...select("pieceTypeId", "Tipo de peça", "Todos os tipos", pieceTypes),
        ...select("dueState", "Prazo", "Todos os prazos", [
          ...Object.entries(DUE_STATE).map(([value, { label }]) => ({ value, label })),
          { value: "NONE", label: "Sem prazo correndo" },
        ]),
      ]}
      hasActiveFilters={state.hasActiveFilters}
      onClear={state.reset}
    >
      <FilterSwitch label="Só as minhas" checked={mine} disabled={onlyMine} onChange={(on) => setFilter("assigneeId", on ? "me" : "")} />
      <FilterSwitch label="Urgentes" checked={filters.urgent === "true"} onChange={(on) => setFilter("urgent", on ? "true" : "")} />
      {children}
    </FilterBar>
  );
}

export function FilterSwitch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex h-10 items-center gap-2 px-1">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      <Label htmlFor={id} className="whitespace-nowrap font-normal">
        {label}
      </Label>
    </div>
  );
}
