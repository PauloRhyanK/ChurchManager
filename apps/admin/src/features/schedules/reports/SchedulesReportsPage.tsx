import { BarChart3 } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function SchedulesReportsPage() {
  return (
    <ComingSoonPage
      title="Relatórios de escalas"
      icon={BarChart3}
      description="Escala por evento, por ministério e frequência do voluntário."
    />
  );
}
