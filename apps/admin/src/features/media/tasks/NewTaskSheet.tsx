import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { taskKeys, tasksApi } from "./api";
import { ChannelsField, OptionSelect } from "./fields";
import type { CreateTaskBody, MediaChannel, TaskDetail } from "./types";
import { useTaskOptions } from "./use-task-options";

const schema = z.object({
  title: z.string().trim().min(1, "Informe o título.").max(160, "O título deve ter no máximo 160 caracteres."),
  description: z.string().trim().max(10_000, "A descrição deve ter no máximo 10.000 caracteres."),
  pieceTypeId: z.string(),
  assigneeId: z.string(),
  dueDate: z.string(),
  publishDate: z.string(),
  ministryId: z.string(),
  eventId: z.string(),
  channels: z.array(z.string() as unknown as z.ZodType<MediaChannel>),
  urgent: z.boolean(),
});
type Values = z.infer<typeof schema>;

const EMPTY: Values = {
  title: "",
  description: "",
  pieceTypeId: "",
  assigneeId: "",
  dueDate: "",
  publishDate: "",
  ministryId: "",
  eventId: "",
  channels: [],
  urgent: false,
};

/** Campo a campo, e só o que foi preenchido. */
function toBody(v: Values): CreateTaskBody {
  const body: CreateTaskBody = { title: v.title };
  if (v.description) body.description = v.description;
  if (v.pieceTypeId) body.pieceTypeId = v.pieceTypeId;
  if (v.assigneeId) body.assigneeId = v.assigneeId;
  if (v.dueDate) body.dueDate = v.dueDate;
  if (v.publishDate) body.publishDate = v.publishDate;
  if (v.ministryId) body.ministryId = v.ministryId;
  if (v.eventId) body.eventId = v.eventId;
  if (v.channels.length > 0) body.channels = v.channels;
  if (v.urgent) body.urgent = true;
  return body;
}

interface NewTaskSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => void;
}

/** Demanda sem pedido, criada pela equipe. O checklist vem do tipo de peça. */
export function NewTaskSheet({ open, onOpenChange, onCreated }: NewTaskSheetProps) {
  const qc = useQueryClient();
  const { team, pieceTypes, ministries, events } = useTaskOptions();
  return (
    <SideSheetForm
      open={open}
      onOpenChange={onOpenChange}
      title="Nova demanda"
      schema={schema}
      defaultValues={EMPTY}
      submitLabel="Criar demanda"
      width="lg"
      onSubmit={(values) => tasksApi.create(toBody(values))}
      onSuccess={(result) => {
        const task = result as TaskDetail;
        void qc.invalidateQueries({ queryKey: taskKeys.all });
        toast.success(`Demanda #${task.number} criada.`);
        onCreated(task.id);
      }}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="title" label="Título">
            {(field) => <Input {...field} maxLength={160} autoFocus />}
          </FormRow>
          <FormRow control={form.control} name="description" label="Descrição">
            {(field) => <Textarea {...field} rows={3} />}
          </FormRow>
          <div className="grid gap-4 sm:grid-cols-2">
            {pieceTypes && (
              <FormRow control={form.control} name="pieceTypeId" label="Tipo de peça">
                {(field) => <OptionSelect {...field} options={pieceTypes} emptyLabel="Sem tipo" />}
              </FormRow>
            )}
            {team && (
              <FormRow control={form.control} name="assigneeId" label="Responsável">
                {(field) => <OptionSelect {...field} options={team} emptyLabel="Ninguém ainda" />}
              </FormRow>
            )}
            <FormRow control={form.control} name="dueDate" label="Prazo">
              {(field) => <DateField {...field} className="sm:w-full" />}
            </FormRow>
            <FormRow control={form.control} name="publishDate" label="Data de publicação">
              {(field) => <DateField {...field} className="sm:w-full" />}
            </FormRow>
            {ministries && (
              <FormRow control={form.control} name="ministryId" label="Ministério">
                {(field) => <OptionSelect {...field} options={ministries} emptyLabel="Nenhum" />}
              </FormRow>
            )}
            {events && (
              <FormRow control={form.control} name="eventId" label="Evento">
                {(field) => <OptionSelect {...field} options={events} emptyLabel="Nenhum" />}
              </FormRow>
            )}
          </div>
          <FormRow control={form.control} name="channels" label="Canais">
            {(field) => <ChannelsField value={field.value} onChange={field.onChange} />}
          </FormRow>
          <FormRow control={form.control} name="urgent" label="Urgente" className="flex items-center gap-3 space-y-0">
            {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}
