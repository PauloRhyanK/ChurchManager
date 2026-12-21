import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/features/members/shared/SelectField";
import { cellsApi } from "../shared/cells-api";
import { PLANNING_TYPES, cellKeys, type PlanningEventType } from "../shared/types";

const schema = z.object({
  type: z.string(),
  title: z.string().trim().min(1, "Informe o título."),
  description: z.string(),
  range: z.boolean(),
  startDate: z.string().min(1, "Informe a data."),
  endDate: z.string(),
  allDay: z.boolean(),
  startTime: z.string(),
  endTime: z.string(),
});
type Values = z.infer<typeof schema>;

export interface EventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cellId: string;
  /** Sem `event`, cria. */
  event?: { id: string; type: PlanningEventType; title: string; description: string | null; allDay: boolean; startDate: string; endDate: string | null; startTime: string | null; endTime: string | null };
  defaultDate?: string;
  onDelete?: () => void;
}

/** Novo evento de planejamento (ou edição): tipo, um dia ou de/até, horário, título e descrição. */
export function EventSheet({ open, onOpenChange, cellId, event, defaultDate, onDelete }: EventSheetProps) {
  const qc = useQueryClient();
  const defaults: Values = {
    type: event?.type ?? "COMMUNION",
    title: event?.title ?? "",
    description: event?.description ?? "",
    range: !!event?.endDate,
    startDate: event?.startDate ?? defaultDate ?? "",
    endDate: event?.endDate ?? "",
    allDay: event?.allDay ?? false,
    startTime: event?.startTime ?? "09:00",
    endTime: event?.endTime ?? "11:00",
  };
  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={onOpenChange}
      title={event ? "Editar evento" : "Novo evento"}
      schema={schema}
      defaultValues={defaults}
      width="md"
      footerExtra={
        event && onDelete ? (
          <button type="button" className="text-sm text-destructive underline-offset-4 hover:underline" onClick={onDelete}>
            Excluir evento
          </button>
        ) : undefined
      }
      onSubmit={async (v) => {
        const body = {
          type: v.type as PlanningEventType,
          title: v.title.trim(),
          description: v.description.trim() || null,
          allDay: v.allDay,
          startDate: v.startDate,
          endDate: v.range && v.endDate ? v.endDate : null,
          startTime: v.allDay ? null : v.startTime || null,
          endTime: v.allDay ? null : v.endTime || null,
        };
        return event ? cellsApi.updateEvent(cellId, event.id, body) : cellsApi.createEvent(cellId, body);
      }}
      onSuccess={() => {
        void qc.invalidateQueries({ queryKey: ["cells", "calendar"] });
        void qc.invalidateQueries({ queryKey: cellKeys.generalCalendar });
        toast.success(event ? "Evento atualizado." : "Evento criado.");
      }}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="type" label="Tipo de evento">
            {(field) => <SelectField value={field.value} onChange={field.onChange} options={PLANNING_TYPES.map((t) => ({ value: t.value, label: t.label }))} />}
          </FormRow>
          <FormRow control={form.control} name="title" label="Título">
            {(field) => <Input autoComplete="off" autoFocus {...field} />}
          </FormRow>
          <FormRow control={form.control} name="range" label="Vários dias (de / até)">
            {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          </FormRow>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormRow control={form.control} name="startDate" label={form.watch("range") ? "De" : "Data"}>
              {(field) => <DateField {...field} className="sm:w-full" />}
            </FormRow>
            {form.watch("range") && (
              <FormRow control={form.control} name="endDate" label="Até">
                {(field) => <DateField {...field} min={form.watch("startDate")} className="sm:w-full" />}
              </FormRow>
            )}
          </div>
          <FormRow control={form.control} name="allDay" label="Dia inteiro">
            {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          </FormRow>
          {!form.watch("allDay") && (
            <div className="grid grid-cols-2 gap-4">
              <FormRow control={form.control} name="startTime" label="Início">
                {(field) => <Input type="time" {...field} />}
              </FormRow>
              <FormRow control={form.control} name="endTime" label="Fim">
                {(field) => <Input type="time" {...field} />}
              </FormRow>
            </div>
          )}
          <FormRow control={form.control} name="description" label="Descrição">
            {(field) => <Textarea rows={3} {...field} />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}
