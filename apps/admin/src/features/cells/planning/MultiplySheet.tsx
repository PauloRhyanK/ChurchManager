import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { MemberSelect } from "@/features/members/shared";
import { SelectField } from "@/features/members/shared/SelectField";
import { cellsApi } from "../shared/cells-api";
import { WEEKDAY_OPTIONS, cellKeys } from "../shared/types";

const schema = z.object({
  name: z.string().trim().min(2, "Informe o nome da nova célula."),
  leaderMemberId: z.string().min(1, "Escolha o líder da nova célula."),
  assistantMemberId: z.string(),
  participantMemberIds: z.array(z.string()),
  weekday: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  district: z.string(),
  city: z.string(),
  endMother: z.boolean(),
});
type Values = z.infer<typeof schema>;

/** Assistente de multiplicação: cria a célula filha, leva as pessoas escolhidas e marca a mãe. */
export function MultiplySheet({ cellId, open, onOpenChange }: { cellId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const goals = useQuery({ queryKey: cellKeys.goals(cellId), queryFn: () => cellsApi.goals(cellId) });
  const cell = useQuery({ queryKey: cellKeys.detail(cellId), queryFn: () => cellsApi.get(cellId) });
  const roster = goals.data?.roster ?? [];
  const defaults: Values = {
    name: cell.data ? `${cell.data.name} 2` : "",
    leaderMemberId: goals.data?.trainees[0]?.memberId ?? "",
    assistantMemberId: "",
    participantMemberIds: [],
    weekday: cell.data?.weekday != null ? String(cell.data.weekday) : "",
    startsAt: cell.data?.startsAt ?? "",
    endsAt: cell.data?.endsAt ?? "",
    district: "",
    city: cell.data?.city ?? "",
    endMother: false,
  };
  return (
    <SideSheetForm<Values, Values>
      open={open && !!goals.data && !!cell.data}
      onOpenChange={onOpenChange}
      title="Multiplicar célula"
      description="Cria a nova célula, leva as pessoas escolhidas e guarda a origem."
      schema={schema}
      defaultValues={defaults}
      submitLabel="Multiplicar"
      width="lg"
      onSubmit={(v) =>
        cellsApi.multiply(cellId, {
          name: v.name.trim(),
          leaderMemberId: v.leaderMemberId,
          assistantMemberIds: v.assistantMemberId ? [v.assistantMemberId] : [],
          participantMemberIds: v.participantMemberIds,
          weekday: v.weekday === "" ? null : Number(v.weekday),
          startsAt: v.startsAt || null,
          endsAt: v.endsAt || null,
          district: v.district.trim() || null,
          city: v.city.trim() || null,
          endMother: v.endMother,
        })
      }
      onSuccess={(saved) => {
        const res = saved as { id: string; moved: number };
        void qc.invalidateQueries({ queryKey: cellKeys.all });
        toast.success(`Célula criada com ${res.moved} ${res.moved === 1 ? "pessoa" : "pessoas"}.`);
        navigate(`/celulas/${res.id}`);
      }}
    >
      {(form) => {
        const chosen = form.watch("participantMemberIds");
        const toggle = (id: string) => form.setValue("participantMemberIds", chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id], { shouldDirty: true });
        return (
          <>
            <FormRow control={form.control} name="name" label="Nome da nova célula">
              {(field) => <Input autoComplete="off" {...field} />}
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow control={form.control} name="leaderMemberId" label="Líder">
                {(field) => (
                  <MemberSelect
                    value={field.value || null}
                    onChange={(id) => field.onChange(id ?? "")}
                    placeholder={goals.data?.newHost ? `Sugestão: ${goals.data.newHost.name ?? "anfitrião"}` : "Escolher o líder"}
                  />
                )}
              </FormRow>
              <FormRow control={form.control} name="assistantMemberId" label="Auxiliar (opcional)">
                {(field) => <MemberSelect value={field.value || null} onChange={(id) => field.onChange(id ?? "")} placeholder="Escolher" />}
              </FormRow>
              <FormRow control={form.control} name="weekday" label="Dia da semana">
                {(field) => <SelectField value={field.value} onChange={field.onChange} options={WEEKDAY_OPTIONS} emptyLabel="Sem dia fixo" />}
              </FormRow>
              <div className="grid grid-cols-2 gap-2">
                <FormRow control={form.control} name="startsAt" label="Início">
                  {(field) => <Input type="time" {...field} />}
                </FormRow>
                <FormRow control={form.control} name="endsAt" label="Fim">
                  {(field) => <Input type="time" {...field} />}
                </FormRow>
              </div>
              <FormRow control={form.control} name="district" label="Bairro">
                {(field) => <Input {...field} />}
              </FormRow>
              <FormRow control={form.control} name="city" label="Cidade">
                {(field) => <Input {...field} />}
              </FormRow>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">
                Quem vai para a nova célula <span className="font-normal text-muted-foreground">({chosen.length} de {roster.length})</span>
              </p>
              <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                {roster.map((p) => (
                  <li key={p.memberId}>
                    <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-muted">
                      <Checkbox checked={chosen.includes(p.memberId)} onCheckedChange={() => toggle(p.memberId)} />
                      <span className="truncate">{p.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
            <FormRow control={form.control} name="endMother" label="Encerrar a célula de origem" description="Marca a célula como multiplicada e ela deixa de reunir. Se não marcar, ela continua ativa.">
              {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
            </FormRow>
          </>
        );
      }}
    </SideSheetForm>
  );
}
