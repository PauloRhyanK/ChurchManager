import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Plane, Plus, Sprout, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { cellsApi } from "../shared/cells-api";
import { todayIso } from "../shared/helpers";
import { cellKeys, type CalendarItem } from "../shared/types";
import { EventSheet } from "./EventSheet";
import { GoalsSection } from "./GoalsSection";
import { MonthCalendar } from "./MonthCalendar";
import { monthWindow } from "./calendar-utils";
import { RecessSection } from "./RecessSection";
import { RolesSection } from "./RolesSection";

type Section = "calendario" | "papeis" | "recesso" | "submetas";
const SECTIONS: { value: Section; label: string; icon: typeof CalendarDays }[] = [
  { value: "calendario", label: "Calendário", icon: CalendarDays },
  { value: "papeis", label: "Papéis", icon: UsersRound },
  { value: "recesso", label: "Recesso", icon: Plane },
  { value: "submetas", label: "Submetas", icon: Sprout },
];

/** Aba Planejamento da ficha: calendário, papéis, recesso e submetas/multiplicação. */
export function PlanningTab({ cellId, canEdit, canManage, active }: { cellId: string; canEdit: boolean; canManage: boolean; active: boolean }) {
  const qc = useQueryClient();
  const [section, setSection] = useState<Section>("calendario");
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [sheet, setSheet] = useState<{ event?: CalendarItem; date?: string } | null>(null);
  const [deleting, setDeleting] = useState<CalendarItem | null>(null);
  const { gridStart, gridEnd } = monthWindow(month);
  const cal = useQuery({ queryKey: cellKeys.calendar(cellId, gridStart, gridEnd), queryFn: () => cellsApi.calendar(cellId, gridStart, gridEnd) });
  const editing = useMemo(() => {
    const e = sheet?.event;
    if (!e) return undefined;
    return { id: e.id, type: e.type ?? "COMMUNION", title: e.title, description: e.description ?? null, allDay: e.allDay, startDate: e.startDate, endDate: e.endDate !== e.startDate ? e.endDate : null, startTime: e.startTime, endTime: e.endTime };
  }, [sheet]);
  const canPlan = canEdit && active;

  const remove = async () => {
    if (!deleting) return;
    try {
      await cellsApi.deleteEvent(cellId, deleting.id);
      void qc.invalidateQueries({ queryKey: ["cells", "calendar"] });
      toast.success("Evento excluído.");
      setSheet(null);
    } catch (e) {
      toast.error(getApiErrorMessage(e));
      throw e;
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Planejamento" className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1">
          {SECTIONS.map((s) => (
            <button
              key={s.value}
              role="tab"
              type="button"
              aria-selected={section === s.value}
              title={s.label}
              onClick={() => setSection(s.value)}
              className={cn(
                "inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-sm",
                section === s.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <s.icon className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">{s.label}</span>
              <span className="sm:hidden">{s.label}</span>
            </button>
          ))}
        </div>
        {section === "calendario" && canPlan && (
          <Button className="gap-2" onClick={() => setSheet({ date: todayIso() })}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo evento
          </Button>
        )}
      </div>

      {section === "calendario" && (
        <MonthCalendar
          month={month}
          onMonthChange={setMonth}
          items={cal.data?.items ?? []}
          loading={cal.isFetching}
          onItemClick={(it) => it.kind === "PLANNING" && canPlan && setSheet({ event: it })}
          onDayClick={undefined}
        />
      )}
      {section === "papeis" && <RolesSection cellId={cellId} canEdit={canPlan} />}
      {section === "recesso" && <RecessSection cellId={cellId} canEdit={canPlan} />}
      {section === "submetas" && <GoalsSection cellId={cellId} canEdit={canEdit} canManage={canManage && active} />}

      {sheet && (
        <EventSheet
          key={sheet.event?.id ?? "new"}
          open
          onOpenChange={(o) => !o && setSheet(null)}
          cellId={cellId}
          event={editing}
          defaultDate={sheet.date}
          onDelete={sheet.event ? () => setDeleting(sheet.event!) : undefined}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Excluir este evento?"
        confirmLabel="Excluir"
        destructive
        onConfirm={remove}
      />
    </div>
  );
}
