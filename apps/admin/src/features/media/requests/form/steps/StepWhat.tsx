import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MEDIA_CHANNEL_LABELS } from "../../labels";
import type { MediaChannel, PieceTypeQuestion } from "../../types";
import { Field, SELECT_CLASS, type StepProps } from "./shared";

function Question({
  id,
  question,
  value,
  error,
  onChange,
}: {
  id: string;
  question: PieceTypeQuestion;
  value: string | number | undefined;
  error?: string;
  onChange: (value: string | number) => void;
}) {
  const label = question.required ? question.label : `${question.label} (opcional)`;
  return (
    <Field id={id} label={label} error={error}>
      {question.type === "SELECT" ? (
        <select id={id} className={SELECT_CLASS} value={value === undefined ? "" : String(value)} onChange={(e) => onChange(e.target.value)}>
          <option value="">Escolha…</option>
          {(question.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : question.type === "NUMBER" ? (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          value={value === undefined ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
      ) : (
        <Input id={id} maxLength={500} value={value === undefined ? "" : String(value)} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

export function StepWhat({ config, values, set, errors }: StepProps) {
  const full = values.items.length >= config.limits.maxItems;

  function toggleType(pieceTypeId: string, on: boolean) {
    set(
      "items",
      on
        ? [...values.items, { pieceTypeId, quantity: 1, answers: {}, notes: "" }]
        : values.items.filter((item) => item.pieceTypeId !== pieceTypeId),
    );
  }

  function toggleChannel(channel: MediaChannel, on: boolean) {
    set("channels", on ? [...values.channels, channel] : values.channels.filter((c) => c !== channel));
  }

  return (
    <div className="space-y-5">
      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">O que você precisa?</legend>
        {config.pieceTypes.map((type) => {
          const index = values.items.findIndex((item) => item.pieceTypeId === type.id);
          const item = values.items[index];
          const checkId = `piece-${type.id}`;
          return (
            <div key={type.id} className="rounded-xl border bg-card p-3">
              <div className="flex items-start gap-3">
                <Checkbox
                  id={checkId}
                  checked={Boolean(item)}
                  disabled={!item && full}
                  onCheckedChange={(on) => toggleType(type.id, on === true)}
                  className="mt-0.5"
                />
                <Label htmlFor={checkId} className="flex-1 space-y-0.5 font-normal">
                  <span className="block font-medium">{type.name}</span>
                  <span className="block text-xs text-muted-foreground">mín. {type.minLeadDays} dias</span>
                  {type.description && <span className="block text-xs text-muted-foreground">{type.description}</span>}
                </Label>
              </div>
              {item && (
                <div className="mt-3 space-y-3 border-t pt-3">
                  <Field id={`${checkId}-qty`} label={`Quantidade de ${type.name}`} error={errors[`items.${index}.quantity`]}>
                    <Input
                      id={`${checkId}-qty`}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={20}
                      className="w-28"
                      value={Number.isFinite(item.quantity) ? item.quantity : ""}
                      onChange={(e) => set(`items.${index}.quantity`, e.target.value === "" ? Number.NaN : Number(e.target.value))}
                    />
                  </Field>
                  {type.extraQuestions.map((q) => (
                    <Question
                      key={q.key}
                      id={`${checkId}-q-${q.key}`}
                      question={q}
                      value={item.answers[q.key]}
                      error={errors[`items.${index}.answers.${q.key}`]}
                      onChange={(v) => set(`items.${index}.answers`, { ...item.answers, [q.key]: v })}
                    />
                  ))}
                  <Field id={`${checkId}-notes`} label={`Observação sobre ${type.name} (opcional)`} error={errors[`items.${index}.notes`]}>
                    <Textarea
                      id={`${checkId}-notes`}
                      rows={2}
                      maxLength={500}
                      value={item.notes}
                      onChange={(e) => set(`items.${index}.notes`, e.target.value)}
                    />
                  </Field>
                </div>
              )}
            </div>
          );
        })}
        {errors.items && (
          <p role="alert" className="text-sm text-destructive">
            {errors.items}
          </p>
        )}
        {full && <p className="text-xs text-muted-foreground">Você chegou ao limite de {config.limits.maxItems} peças por pedido.</p>}
      </fieldset>

      {config.channels.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Onde vai aparecer? (opcional)</legend>
          <div className="grid grid-cols-2 gap-2">
            {config.channels.map((channel) => (
              <Label key={channel} htmlFor={`channel-${channel}`} className="flex items-center gap-2 rounded-lg border bg-card p-2.5 font-normal">
                <Checkbox
                  id={`channel-${channel}`}
                  checked={values.channels.includes(channel)}
                  onCheckedChange={(on) => toggleChannel(channel, on === true)}
                />
                {MEDIA_CHANNEL_LABELS[channel]}
              </Label>
            ))}
          </div>
          {errors.channels && (
            <p role="alert" className="text-sm text-destructive">
              {errors.channels}
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}
