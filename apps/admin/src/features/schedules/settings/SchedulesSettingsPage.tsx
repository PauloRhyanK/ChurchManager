import { Settings2 } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function SchedulesSettingsPage() {
  return (
    <ComingSoonPage
      title="Configurações de escalas"
      icon={Settings2}
      description="Regras de troca, limites por semana e confirmação."
    />
  );
}
