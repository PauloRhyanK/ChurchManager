import { CalendarCheck } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function SchedulesPage() {
  return (
    <ComingSoonPage
      title="Escalas"
      icon={CalendarCheck}
      description="Escalas por culto e evento, com vagas por função."
    />
  );
}
