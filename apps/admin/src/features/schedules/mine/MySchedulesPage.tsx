import { UserCheck } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function MySchedulesPage() {
  return (
    <ComingSoonPage
      title="Minhas escalas"
      icon={UserCheck}
      description="Suas próximas escalas para confirmar ou trocar."
    />
  );
}
