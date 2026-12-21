import { useState } from "react";
import { PhoneField } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { Field, SELECT_CLASS, type StepProps } from "./shared";

const OTHER = "__other";

export function StepWho({ config, values, set, errors }: StepProps) {
  const [other, setOther] = useState(values.ministryId === "" && values.ministryOther.trim() !== "");

  function pickMinistry(value: string) {
    setOther(value === OTHER);
    set("ministryId", value === OTHER ? "" : value);
    set("ministryOther", "");
  }

  /** D13: o evento dá o título e, se o texto obrigatório está vazio, "<data por extenso> · <local>". */
  function pickEvent(id: string) {
    const previous = config.events.find((e) => e.id === values.eventId);
    set("eventId", id);
    const event = config.events.find((e) => e.id === id);
    if (!event) return;
    // Título já digitado pela pessoa não é sobrescrito.
    if (values.title.trim() === "" || values.title === previous?.title) set("title", event.title);
    if (values.mandatoryText.trim() === "") {
      const when = formatDate(event.startsAt, "long");
      set("mandatoryText", event.location ? `${when} · ${event.location}` : when);
    }
  }

  return (
    <div className="space-y-4">
      <Field id="req-name" label="Seu nome" error={errors["requester.name"]}>
        <Input
          id="req-name"
          autoComplete="name"
          value={values.requester.name}
          onChange={(e) => set("requester.name", e.target.value)}
        />
      </Field>
      <Field id="req-phone" label="WhatsApp" error={errors["requester.phone"]} hint="Com DDD. A equipe fala com você por aqui.">
        <PhoneField id="req-phone" value={values.requester.phone} onChange={(digits) => set("requester.phone", digits)} />
      </Field>
      <Field id="req-email" label="E-mail (opcional)" error={errors["requester.email"]}>
        <Input
          id="req-email"
          type="email"
          autoComplete="email"
          value={values.requester.email}
          onChange={(e) => set("requester.email", e.target.value)}
        />
      </Field>
      <Field id="req-ministry" label="Ministério" error={errors.ministryId}>
        <select
          id="req-ministry"
          className={SELECT_CLASS}
          value={other ? OTHER : values.ministryId}
          onChange={(e) => pickMinistry(e.target.value)}
        >
          <option value="">Escolha…</option>
          {config.ministries.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          <option value={OTHER}>Outro</option>
        </select>
      </Field>
      {other && (
        <Field id="req-ministry-other" label="Qual ministério?" error={errors.ministryOther}>
          <Input
            id="req-ministry-other"
            maxLength={120}
            value={values.ministryOther}
            onChange={(e) => set("ministryOther", e.target.value)}
          />
        </Field>
      )}
      {config.events.length > 0 && (
        <Field
          id="req-event"
          label="Evento (opcional)"
          error={errors.eventId}
          hint="Escolher o evento já preenche o título e o texto obrigatório."
        >
          <select id="req-event" className={SELECT_CLASS} value={values.eventId} onChange={(e) => pickEvent(e.target.value)}>
            <option value="">Nenhum</option>
            {config.events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
              </option>
            ))}
          </select>
        </Field>
      )}
    </div>
  );
}
