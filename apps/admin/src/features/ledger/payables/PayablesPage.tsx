import { CalendarClock } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function PayablesPage() {
  return (
    <ComingSoonPage
      title="A pagar e a receber"
      icon={CalendarClock}
      description="Agenda de vencimentos, parcelas e aprovação de despesa."
    />
  );
}
