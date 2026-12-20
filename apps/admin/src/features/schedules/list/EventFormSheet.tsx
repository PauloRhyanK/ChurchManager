import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, SideSheetForm } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toDateInputValue } from "@/lib/format";
import { schedulesApi } from "../shared/api";
import { PERIODICITY_LABELS, SCHEDULES_KEY } from "../shared/labels";
import type { Periodicity, ScaleEventItem } from "../shared/types";

const NONE = "__none";

const schema = z
  .object({
    sourceKind: z.enum(["NONE", "WORSHIP", "EVENT"]),
    sourceId: z.string(),
    name: z.string().trim().max(160, "Máximo de 160 caracteres."),
    date: z.string().min(1, "Informe a data."),
    startTime: z.string().min(1, "Informe a hora."),
    endTime: z.string(),
    location: z.string().max(255),
    description: z.string().max(4000),
    ministryIds: z.array(z.string()),
    copyFromEventId: z.string(),
    repeat: z.boolean(),
    periodicity: z.string(),
    repeatUntil: z.string(),
    scope: z.enum(["this", "series"]),
  })
  .superRefine((v, ctx) => {
    if (v.sourceKind === "NONE" && !v.name) ctx.addIssue({ code: "custom", path: ["name"], message: "Informe o nome do evento." });
    if (v.endTime && v.endTime <= v.startTime) ctx.addIssue({ code: "custom", path: ["endTime"], message: "A hora final deve ser depois da inicial." });
    if (v.repeat && !v.repeatUntil) ctx.addIssue({ code: "custom", path: ["repeatUntil"], message: "Informe até quando repetir." });
    if (v.repeat && v.repeatUntil && v.repeatUntil < v.date) ctx.addIssue({ code: "custom", path: ["repeatUntil"], message: "Não pode ser antes da data do evento." });
  });
type Values = z.infer<typeof schema>;

/** Criar (avulso, recorrente, a partir de culto/evento, copiando funções) ou editar um evento escalável. */
export function EventFormSheet({
  event,
  open,
  onClose,
  onSaved,
}: {
  event: ScaleEventItem | null;
  open: boolean;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const editing = !!event;
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries, enabled: open });
  const sources = useQuery({ queryKey: [...SCHEDULES_KEY, "sources"], queryFn: schedulesApi.sources, enabled: open && !editing });
  const recent = useQuery({
    queryKey: [...SCHEDULES_KEY, "copy-sources"],
    queryFn: () => {
      const from = new Date();
      from.setDate(from.getDate() - 30);
      return schedulesApi.events({ from: toDateInputValue(from), limit: 60 });
    },
    enabled: open && !editing,
  });

  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? "Editar evento" : "Novo evento"}
      width="lg"
      schema={schema}
      defaultValues={{
        sourceKind: "NONE",
        sourceId: "",
        name: event?.name ?? "",
        date: event?.date ?? toDateInputValue(new Date()),
        startTime: event?.time ?? "19:00",
        endTime: event?.endTime ?? "",
        location: event?.location ?? "",
        description: event?.description ?? "",
        ministryIds: event?.ministries.map((m) => m.ministryId) ?? [],
        copyFromEventId: "",
        repeat: false,
        periodicity: "WEEKLY",
        repeatUntil: "",
        scope: "this",
      }}
      onSubmit={async (v) => {
        const base = {
          name: v.name || undefined,
          description: v.description.trim() || null,
          date: v.date,
          startTime: v.startTime,
          endTime: v.endTime || null,
          location: v.location.trim() || null,
        };
        if (event) {
          await schedulesApi.updateEvent(event.id, { ...base, name: v.name || event.name }, v.scope);
          const before = event.ministries.map((m) => m.ministryId).sort().join();
          if (before !== [...v.ministryIds].sort().join()) await schedulesApi.setEventMinistries(event.id, v.ministryIds, v.scope);
          await qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
          return { id: event.id };
        }
        const res = await schedulesApi.createEvent({
          ...base,
          worshipServiceId: v.sourceKind === "WORSHIP" && v.sourceId ? v.sourceId : undefined,
          eventId: v.sourceKind === "EVENT" && v.sourceId ? v.sourceId : undefined,
          ministryIds: v.ministryIds,
          copyFromEventId: v.copyFromEventId || undefined,
          periodicity: v.repeat ? v.periodicity : undefined,
          repeatUntil: v.repeat ? v.repeatUntil : undefined,
        });
        await qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
        return res;
      }}
      onSuccess={(res) => {
        const r = res as { id: string; count?: number; omittedRoles?: number };
        toast.success(editing ? "Evento atualizado." : r.count && r.count > 1 ? `${r.count} eventos criados.` : "Evento criado.");
        if (r.omittedRoles) toast.warning(`${r.omittedRoles} função(ões) deixaram de existir e não foram copiadas.`);
        onSaved?.(r.id);
      }}
    >
      {(form) => {
        const kind = form.watch("sourceKind");
        const repeat = form.watch("repeat");
        const ministryIds = form.watch("ministryIds");
        const fillFrom = (id: string, k: "WORSHIP" | "EVENT") => {
          const s = k === "WORSHIP" ? sources.data?.worshipServices.find((x) => x.id === id) : sources.data?.events.find((x) => x.id === id);
          if (!s) return;
          form.setValue("name", s.name);
          form.setValue("date", s.date);
          if (s.time) form.setValue("startTime", s.time);
        };
        return (
          <>
            {!editing && (
              <FormRow control={form.control} name="sourceKind" label="Origem do evento">
                {(f) => (
                  <Select
                    value={f.value}
                    onValueChange={(v) => {
                      f.onChange(v);
                      form.setValue("sourceId", "");
                    }}
                  >
                    <SelectTrigger aria-label="Origem">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NONE">Evento avulso</SelectItem>
                      <SelectItem value="WORSHIP">Culto já cadastrado</SelectItem>
                      <SelectItem value="EVENT">Evento já cadastrado</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
            )}
            {!editing && kind !== "NONE" && (
              <FormRow control={form.control} name="sourceId" label={kind === "WORSHIP" ? "Culto" : "Evento"}>
                {(f) => (
                  <Select
                    value={f.value || NONE}
                    onValueChange={(v) => {
                      const id = v === NONE ? "" : v;
                      f.onChange(id);
                      if (id) fillFrom(id, kind as "WORSHIP" | "EVENT");
                    }}
                  >
                    <SelectTrigger aria-label="Origem">
                      <SelectValue placeholder="Escolha" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Escolha…</SelectItem>
                      {(kind === "WORSHIP" ? sources.data?.worshipServices : sources.data?.events)?.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.date.split("-").reverse().join("/")} · {s.name}
                          {s.used ? " (já escalado)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
            )}
            <FormRow control={form.control} name="name" label="Nome">
              {(f) => <Input {...f} maxLength={160} placeholder="Ex.: Culto de domingo" />}
            </FormRow>
            <div className="grid gap-3 sm:grid-cols-3">
              <FormRow control={form.control} name="date" label="Data">
                {(f) => <DateField {...f} className="sm:w-full" />}
              </FormRow>
              <FormRow control={form.control} name="startTime" label="Início">
                {(f) => <Input {...f} type="time" />}
              </FormRow>
              <FormRow control={form.control} name="endTime" label="Fim (opcional)">
                {(f) => <Input {...f} type="time" />}
              </FormRow>
            </div>
            <FormRow control={form.control} name="location" label="Local (opcional)">
              {(f) => <Input {...f} maxLength={255} />}
            </FormRow>
            <FormRow control={form.control} name="description" label="Descrição (opcional)">
              {(f) => <Textarea {...f} rows={3} maxLength={4000} />}
            </FormRow>

            <FormRow control={form.control} name="ministryIds" label="Ministérios que vão servir">
              {(f) => (
                <div className="grid gap-2 sm:grid-cols-2">
                  {(ministries.data ?? []).map((m) => (
                    <label key={m.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                      <Checkbox
                        checked={ministryIds.includes(m.id)}
                        onCheckedChange={(v) => f.onChange(v === true ? [...ministryIds, m.id] : ministryIds.filter((x) => x !== m.id))}
                      />
                      {m.name}
                    </label>
                  ))}
                </div>
              )}
            </FormRow>

            {!editing && (
              <FormRow control={form.control} name="copyFromEventId" label="Copiar funções de outro evento (opcional)">
                {(f) => (
                  <Select value={f.value || NONE} onValueChange={(v) => f.onChange(v === NONE ? "" : v)}>
                    <SelectTrigger aria-label="Copiar de">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Não copiar</SelectItem>
                      {recent.data?.items.map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.date.split("-").reverse().join("/")} · {e.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
            )}

            {!editing && (
              <div className="space-y-3 rounded-md border p-3">
                <FormRow control={form.control} name="repeat" label="Repetir este evento">
                  {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} aria-label="Repetir" />}
                </FormRow>
                {repeat && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormRow control={form.control} name="periodicity" label="Periodicidade">
                      {(f) => (
                        <Select value={f.value} onValueChange={f.onChange}>
                          <SelectTrigger aria-label="Periodicidade">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(Object.keys(PERIODICITY_LABELS) as Periodicity[]).map((k) => (
                              <SelectItem key={k} value={k}>
                                {PERIODICITY_LABELS[k]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </FormRow>
                    <FormRow control={form.control} name="repeatUntil" label="Repetir até" description="No máximo 54 eventos.">
                      {(f) => <DateField {...f} className="sm:w-full" />}
                    </FormRow>
                  </div>
                )}
              </div>
            )}

            {editing && event?.seriesId && (
              <FormRow control={form.control} name="scope" label="Aplicar a">
                {(f) => (
                  <Select value={f.value} onValueChange={f.onChange}>
                    <SelectTrigger aria-label="Aplicar a">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="this">Só este evento</SelectItem>
                      <SelectItem value="series">Este e os próximos da série</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </FormRow>
            )}
          </>
        );
      }}
    </SideSheetForm>
  );
}
