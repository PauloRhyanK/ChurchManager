import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { DateField, PhoneField } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { todayInBrasilia, urgencyOf } from "../urgency";
import { Field, type StepProps } from "./shared";

const REAL_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function StepDeadline({ config, values, set, errors }: StepProps) {
  const today = todayInBrasilia();
  const urgency = REAL_DAY.test(values.dueDate) ? urgencyOf(values.items, config.pieceTypes, values.dueDate, today) : null;
  const a = values.approver;
  const [other, setOther] = useState([a.name, a.phone, a.email].some((v) => v.trim() !== ""));

  function pickApprover(mine: boolean) {
    setOther(!mine);
    if (mine) set("approver", { name: "", phone: "", email: "" });
  }

  return (
    <div className="space-y-4">
      <Field id="due-date" label="Data pedida" error={errors.dueDate} hint="O dia em que a peça precisa estar pronta.">
        <DateField id="due-date" min={today} value={values.dueDate} onChange={(v) => set("dueDate", v)} />
      </Field>
      <Field id="campaign-start" label="Início da campanha (opcional)" error={errors.campaignStartDate}>
        <DateField id="campaign-start" value={values.campaignStartDate} onChange={(v) => set("campaignStartDate", v)} />
      </Field>

      {urgency?.urgent && (
        <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="flex items-start gap-2 text-sm">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {urgency.late.map((l) => `${l.name} pede ${l.minLeadDays} dias.`).join(" ")} Este pedido entra como urgente e depende de
              aceite da coordenação.
            </span>
          </p>
          <Field id="urgent-reason" label="Por que a data ficou curta?" error={errors.urgentReason}>
            <Textarea
              id="urgent-reason"
              rows={3}
              maxLength={500}
              value={values.urgentReason}
              onChange={(e) => set("urgentReason", e.target.value)}
            />
          </Field>
        </div>
      )}

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Quem aprova a peça?</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="approver-kind" checked={!other} onChange={() => pickApprover(true)} />
          Eu mesmo
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="approver-kind" checked={other} onChange={() => pickApprover(false)} />
          Outra pessoa
        </label>
        {other && (
          <div className="space-y-3 rounded-xl border bg-card p-3">
            <Field id="approver-name" label="Nome de quem aprova" error={errors["approver.name"]}>
              <Input id="approver-name" maxLength={255} value={a.name} onChange={(e) => set("approver.name", e.target.value)} />
            </Field>
            <Field id="approver-phone" label="WhatsApp de quem aprova" error={errors["approver.phone"]}>
              <PhoneField id="approver-phone" value={a.phone} onChange={(d) => set("approver.phone", d)} />
            </Field>
            <Field id="approver-email" label="E-mail de quem aprova" error={errors["approver.email"]}>
              <Input id="approver-email" type="email" value={a.email} onChange={(e) => set("approver.email", e.target.value)} />
            </Field>
          </div>
        )}
      </fieldset>
    </div>
  );
}
