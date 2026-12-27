import type { Control, FieldValues } from "react-hook-form";
import { z } from "zod";
import { FormRow } from "@/components/kit";
import { Input } from "@/components/ui/input";

const DAYS = { min: 1, max: 30 };
const daysMessage = `De ${DAYS.min} a ${DAYS.max} dias.`;
const TEXT_MAX = 120;

export const offerSettingsShape = {
  contributionText: z.string().max(TEXT_MAX, `Até ${TEXT_MAX} caracteres.`),
  lastDaysNotice: z.coerce.number({ invalid_type_error: daysMessage }).int(daysMessage).min(DAYS.min, daysMessage).max(DAYS.max, daysMessage),
};

/** O que o membro lê ao contribuir e quando ele é lembrado do fim da oferta. */
export function OfferSettingsFields<T extends FieldValues>({ control }: { control: Control<T> }) {
  const typed = control as unknown as Control<{ contributionText: string; lastDaysNotice: number }>;
  return (
    <section className="space-y-4">
      <h2 className="font-semibold">Oferta aos membros</h2>
      <FormRow control={typed} name="contributionText" label="Para onde vai o valor" description="Aparece para quem contribui. Vazio usa o texto padrão.">
        {(field) => <Input maxLength={TEXT_MAX} placeholder="O valor vai para o ministério de mídia." {...field} />}
      </FormRow>
      <FormRow control={typed} name="lastDaysNotice" label="Avisar quantos dias antes de encerrar">
        {(field) => <Input type="number" inputMode="numeric" min={DAYS.min} max={DAYS.max} className="w-32" {...field} />}
      </FormRow>
    </section>
  );
}
