import { useMutation, useQuery } from "@tanstack/react-query";
import { Eye, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import type { UseFormReturn } from "react-hook-form";
import { FormRow, SideSheetForm, type FilterOption } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/features/members/shared/helpers";
import { ChannelsField, OptionSelect } from "../../tasks/fields";
import { MEDIA_TASK_STATUS } from "../../tasks/labels";
import { useTaskOptions } from "../../tasks/use-task-options";
import { mediaSettingsApi, mediaSettingsKeys } from "../api";
import { rulesApi } from "./api";
import {
  ACTION_LABELS,
  MOVED_STATUSES,
  STALE_STATUSES,
  TARGET_LABELS,
  TRIGGER_LABELS,
  actionsFor,
  fromRule,
  ruleSchema,
  targetsFor,
  toRuleBody,
  toRuleUpdate,
  type RuleFormValues,
} from "./rule-form";
import type { NotifyTarget, Rule, RuleAction, RuleTrigger } from "./types";

/** Regra em edição ou os valores de uma nova (vazia ou de um modelo). */
export type RuleDraft = { rule: Rule } | { values: RuleFormValues };

interface RuleFormSheetProps {
  /** `null` com o painel fechado. */
  draft: RuleDraft | null;
  onClose: () => void;
  onSaved: () => void;
}

export function RuleFormSheet({ draft, onClose, onSaved }: RuleFormSheetProps) {
  const rule = draft && "rule" in draft ? draft.rule : undefined;
  const values = rule ? fromRule(rule) : draft && "values" in draft ? draft.values : undefined;
  return (
    <SideSheetForm<RuleFormValues, RuleFormValues>
      open={draft !== null}
      onOpenChange={(o) => !o && onClose()}
      title={rule ? "Editar regra" : "Nova regra"}
      width="lg"
      schema={ruleSchema}
      defaultValues={values ?? {}}
      onSubmit={(v) => (rule ? rulesApi.update(rule.id, toRuleUpdate(v)) : rulesApi.create(toRuleBody(v)))}
      onSuccess={onSaved}
    >
      {(form) => <Fields form={form} rule={rule} />}
    </SideSheetForm>
  );
}

const optionsOf = <K extends string>(keys: readonly K[], labels: Record<K, string>): FilterOption[] =>
  keys.map((value) => ({ value, label: labels[value] }));
const columnOptions = (keys: typeof MOVED_STATUSES): FilterOption[] => keys.map((value) => ({ value, label: MEDIA_TASK_STATUS[value].label }));

function Fields({ form, rule }: { form: UseFormReturn<RuleFormValues>; rule?: Rule }) {
  const v = form.watch();
  const { control } = form;
  const { ministries } = useTaskOptions();
  const team = useQuery({ queryKey: mediaSettingsKeys.team, queryFn: mediaSettingsApi.team });
  const types = useQuery({ queryKey: mediaSettingsKeys.pieceTypes, queryFn: mediaSettingsApi.pieceTypes });
  const typeOptions = (types.data ?? [])
    .filter((t) => t.active || v.pieceTypeIds.includes(t.id))
    .map((t) => ({ value: t.id, label: t.active ? t.name : `${t.name} (inativo)` }));

  function changeTrigger(trigger: RuleTrigger) {
    form.setValue("trigger", trigger, { shouldDirty: true });
    const allowed = actionsFor(trigger);
    if (!allowed.includes(form.getValues("action"))) form.setValue("action", allowed[0], { shouldDirty: true });
  }

  return (
    <>
      <FormRow control={control} name="name" label="Nome da regra" description="Aparece no histórico da demanda.">
        {(f) => <Input {...f} maxLength={120} autoFocus />}
      </FormRow>

      <Part title="Quando">
        <FormRow control={control} name="trigger" label="Acontecimento">
          {(f) => <Choice {...f} options={optionsOf(Object.keys(TRIGGER_LABELS) as RuleTrigger[], TRIGGER_LABELS)} onChange={(t) => changeTrigger(t as RuleTrigger)} />}
        </FormRow>
        {v.trigger === "TASK_MOVED" && (
          <FormRow control={control} name="toStatus" label="Coluna de chegada">
            {(f) => <Choice {...f} options={columnOptions(MOVED_STATUSES)} />}
          </FormRow>
        )}
        {v.trigger === "TASK_STALE" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow control={control} name="staleStatus" label="Parada em">
              {(f) => <Choice {...f} options={columnOptions(STALE_STATUSES)} />}
            </FormRow>
            <FormRow control={control} name="days" label="Há quantos dias">
              {(f) => <DaysInput {...f} min={2} max={60} />}
            </FormRow>
          </div>
        )}
        {v.trigger === "PUBLISH_DATE" && (
          <FormRow control={control} name="daysBefore" label="Quantos dias antes" description="0 avisa no próprio dia. Vale para demanda aprovada e ainda não publicada.">
            {(f) => <DaysInput {...f} min={0} max={7} />}
          </FormRow>
        )}
      </Part>

      <Part title="Só se" hint="Tudo opcional. Em branco, vale para todas.">
        {typeOptions.length > 0 && (
          <FormRow control={control} name="pieceTypeIds" label="Tipo de peça">
            {(f) => <CheckList label="Tipo de peça" options={typeOptions} value={f.value} onChange={f.onChange} />}
          </FormRow>
        )}
        <FormRow control={control} name="channels" label="Canais">
          {(f) => <ChannelsField value={f.value} onChange={f.onChange} />}
        </FormRow>
        {ministries && ministries.length > 0 && (
          <FormRow control={control} name="ministryIds" label="Ministério">
            {(f) => <CheckList label="Ministério" options={ministries} value={f.value} onChange={f.onChange} />}
          </FormRow>
        )}
        <FormRow control={control} name="urgentOnly" label="Só urgentes" className="flex items-center gap-3 space-y-0">
          {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
        </FormRow>
      </Part>

      <Part title="Então">
        <FormRow control={control} name="action" label="O que fazer">
          {(f) => <Choice {...f} options={optionsOf<RuleAction>(actionsFor(v.trigger), ACTION_LABELS)} />}
        </FormRow>
        {v.action === "ASSIGN" && (
          <>
            <FormRow control={control} name="assignUserId" label="Pessoa">
              {(f) => (
                <OptionSelect
                  {...f}
                  options={(team.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
                  emptyLabel="Escolha"
                  currentLabel={rule?.assignUser ? `${rule.assignUser.name} (fora da equipe)` : undefined}
                />
              )}
            </FormRow>
            <FormRow control={control} name="overwrite" label="Trocar quem já for responsável" className="flex items-center gap-3 space-y-0">
              {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
            </FormRow>
          </>
        )}
        {v.action === "ADD_CHECKLIST" && (
          <FormRow control={control} name="checklistItems" label="Itens" description="Um por linha, até 10. Item que a demanda já tem é pulado.">
            {(f) => <Textarea {...f} rows={4} />}
          </FormRow>
        )}
        {v.action === "NOTIFY" && (
          <>
            <FormRow control={control} name="notifyTo" label="Para">
              {(f) => (
                <CheckList
                  label="Para"
                  options={optionsOf(targetsFor(v), TARGET_LABELS)}
                  value={f.value.filter((t) => targetsFor(v).includes(t))}
                  onChange={(to) => f.onChange(to as NotifyTarget[])}
                />
              )}
            </FormRow>
            <FormRow control={control} name="notifyEmails" label="Outros e-mails" description="Um por linha, até 5.">
              {(f) => <Textarea {...f} rows={2} />}
            </FormRow>
            <FormRow control={control} name="message" label="Mensagem (opcional)">
              {(f) => <Textarea {...f} rows={3} maxLength={500} />}
            </FormRow>
          </>
        )}
      </Part>

      <Preview form={form} values={v} />
    </>
  );
}

/** "Ver em quais demandas valeria": o resultado some quando a regra muda, porque já não é dela. */
function Preview({ form, values }: { form: UseFormReturn<RuleFormValues>; values: RuleFormValues }) {
  // O nome não muda onde a regra vale, e a API o exige.
  const body = toRuleBody({ ...values, name: values.name.trim() || "Prévia" });
  const signature = JSON.stringify({ ...body, name: "" });
  const preview = useMutation({ mutationFn: async () => ({ signature, ...(await rulesApi.preview(body)) }) });
  const result = preview.data?.signature === signature ? preview.data : undefined;

  function run() {
    if (!ruleSchema.safeParse({ ...values, name: body.name }).success) return void form.trigger();
    preview.mutate();
  }

  return (
    <section className="space-y-2 rounded-lg border bg-muted/40 p-3">
      <Button type="button" variant="outline" size="sm" className="gap-2" disabled={preview.isPending} onClick={run}>
        {preview.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        Ver em quais demandas valeria
      </Button>
      <div aria-live="polite" className="text-sm">
        {preview.isError && !preview.isPending && <p className="text-destructive">{errorText(preview.error)}</p>}
        {result && (
          <>
            <p className="font-medium">
              {result.matchingNow === 0 ? "Nenhuma demanda aberta agora." : result.matchingNow === 1 ? "1 demanda aberta agora:" : `${result.matchingNow} demandas abertas agora:`}
            </p>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {result.sample.map((t) => (
                <li key={t.id} className="truncate">
                  #{t.number} · {t.title}
                </li>
              ))}
              {result.matchingNow > result.sample.length && <li>e mais {result.matchingNow - result.sample.length}</li>}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-4 border-t pt-4">
      <div>
        <h3 className="font-semibold">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

interface ChoiceProps {
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
}

/** Escolha obrigatória: o `OptionSelect` sempre tem a opção vazia, que aqui não vale. */
function Choice({ value, onChange, options, ...props }: ChoiceProps) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      {...props}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

interface DaysInputProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
}

function DaysInput({ value, onChange, ...props }: DaysInputProps) {
  return (
    <Input
      type="number"
      inputMode="numeric"
      value={Number.isNaN(value) ? "" : value}
      onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
      {...props}
    />
  );
}

function CheckList({ label, options, value, onChange }: { label: string; options: FilterOption[]; value: string[]; onChange: (value: string[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 text-sm">
          <Checkbox checked={value.includes(o.value)} onCheckedChange={(on) => onChange(on === true ? [...value, o.value] : value.filter((x) => x !== o.value))} />
          {o.label}
        </label>
      ))}
    </div>
  );
}
