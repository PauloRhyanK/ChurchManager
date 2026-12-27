import { Plus, Trash2 } from "lucide-react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/features/members/shared/SelectField";
import type { PieceType, PieceTypeBody, TeamMember } from "./api";
import {
  emptyPieceTypeValues,
  MAX_CHAIN,
  MAX_CHECKLIST,
  MAX_QUESTIONS,
  pieceTypeSchema,
  pieceTypeToValues,
  type PieceTypeValues,
} from "./piece-type-body";

const QUESTION_TYPES = [
  { value: "TEXT", label: "Texto" },
  { value: "NUMBER", label: "Número" },
  { value: "SELECT", label: "Escolha de uma lista" },
];

interface Props {
  /** Tipo em edição, `"new"` para criar ou `null` com o painel fechado. */
  editing: PieceType | "new" | null;
  team: TeamMember[];
  onClose: () => void;
  onSubmit: (values: PieceTypeValues, existing: PieceType | undefined) => Promise<PieceTypeBody | unknown>;
  onSaved: () => void;
}

export function PieceTypeSheet({ editing, team, onClose, onSubmit, onSaved }: Props) {
  const current = editing && editing !== "new" ? editing : undefined;
  return (
    <SideSheetForm<PieceTypeValues, PieceTypeValues>
      open={editing !== null}
      onOpenChange={(o) => !o && onClose()}
      title={current ? "Editar tipo de peça" : "Novo tipo de peça"}
      width="lg"
      schema={pieceTypeSchema}
      defaultValues={current ? pieceTypeToValues(current) : emptyPieceTypeValues()}
      onSubmit={(v) => onSubmit(v, current)}
      onSuccess={onSaved}
    >
      {(form) => <Fields form={form} team={team} />}
    </SideSheetForm>
  );
}

function Fields({ form, team }: { form: UseFormReturn<PieceTypeValues>; team: TeamMember[] }) {
  const chain = useFieldArray({ control: form.control, name: "approvalChain" });
  const questions = useFieldArray({ control: form.control, name: "extraQuestions" });
  const checklist = useFieldArray({ control: form.control, name: "defaultChecklist" });
  const stepOptions = [
    { value: "REQUESTER", label: "Solicitante" },
    { value: "COORDINATION", label: "Coordenação" },
    ...team.map((m) => ({ value: `USER:${m.id}`, label: m.name })),
  ];
  const optionsFor = (current: string) =>
    stepOptions.some((o) => o.value === current) || !current ? stepOptions : [...stepOptions, { value: current, label: "Pessoa fora da equipe" }];

  return (
    <>
      <FormRow control={form.control} name="name" label="Nome">
        {(f) => <Input autoFocus {...f} />}
      </FormRow>
      <FormRow control={form.control} name="description" label="Descrição">
        {(f) => <Textarea rows={2} {...f} />}
      </FormRow>
      <FormRow control={form.control} name="minLeadDays" label="Prazo mínimo (dias)" description="Antecedência mínima do pedido para este tipo.">
        {(f) => (
          <Input
            type="number"
            min={0}
            max={365}
            name={f.name}
            ref={f.ref}
            onBlur={f.onBlur}
            value={Number.isNaN(f.value) ? "" : f.value}
            onChange={(e) => f.onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
          />
        )}
      </FormRow>
      <FormRow control={form.control} name="showInBriefing" label="Mostrar no briefing">
        {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
      </FormRow>
      <FormRow control={form.control} name="active" label="Ativo">
        {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
      </FormRow>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Cadeia de aprovação</h3>
        <p className="text-xs text-muted-foreground">Quem aprova a arte, na ordem.</p>
        {chain.fields.map((field, i) => (
          <div key={field.id} className="flex items-start gap-2">
            <span className="mt-2 w-5 text-sm text-muted-foreground">{i + 1}.</span>
            <div className="min-w-0 flex-1">
              <FormRow control={form.control} name={`approvalChain.${i}.step`} label={`Etapa ${i + 1}`}>
                {(f) => <SelectField value={f.value} onChange={f.onChange} options={optionsFor(f.value)} placeholder="Escolher" />}
              </FormRow>
            </div>
            <IconButton icon={Trash2} label={`Remover etapa ${i + 1}`} className="mt-6" onClick={() => chain.remove(i)} />
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="gap-2" disabled={chain.fields.length >= MAX_CHAIN} onClick={() => chain.append({ step: "COORDINATION" })}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar etapa
        </Button>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Perguntas a mais</h3>
        <p className="text-xs text-muted-foreground">Até {MAX_QUESTIONS}, feitas a quem pede este tipo.</p>
        {questions.fields.map((field, i) => (
          <div key={field.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <FormRow control={form.control} name={`extraQuestions.${i}.label`} label={`Pergunta ${i + 1}`}>
                  {(f) => <Input {...f} />}
                </FormRow>
              </div>
              <IconButton icon={Trash2} label={`Remover pergunta ${i + 1}`} className="mt-6" onClick={() => questions.remove(i)} />
            </div>
            <FormRow control={form.control} name={`extraQuestions.${i}.type`} label="Tipo da resposta">
              {(f) => <SelectField value={f.value} onChange={f.onChange} options={QUESTION_TYPES} />}
            </FormRow>
            {form.watch(`extraQuestions.${i}.type`) === "SELECT" && (
              <FormRow control={form.control} name={`extraQuestions.${i}.options`} label="Opções" description="Uma por linha.">
                {(f) => <Textarea rows={3} {...f} />}
              </FormRow>
            )}
            <FormRow control={form.control} name={`extraQuestions.${i}.required`} label="Obrigatória">
              {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
            </FormRow>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2"
          disabled={questions.fields.length >= MAX_QUESTIONS}
          onClick={() => questions.append({ key: "", label: "", type: "TEXT", options: "", required: false })}
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar pergunta
        </Button>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Checklist padrão</h3>
        <p className="text-xs text-muted-foreground">Itens que já nascem na demanda.</p>
        {checklist.fields.map((field, i) => (
          <div key={field.id} className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <FormRow control={form.control} name={`defaultChecklist.${i}.text`} label={`Item ${i + 1}`}>
                {(f) => <Input {...f} />}
              </FormRow>
            </div>
            <IconButton icon={Trash2} label={`Remover item ${i + 1}`} className="mt-6" onClick={() => checklist.remove(i)} />
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="gap-2" disabled={checklist.fields.length >= MAX_CHECKLIST} onClick={() => checklist.append({ text: "" })}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar item
        </Button>
      </section>
    </>
  );
}
