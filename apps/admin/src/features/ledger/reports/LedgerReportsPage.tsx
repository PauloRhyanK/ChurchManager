import { BarChart3 } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function LedgerReportsPage() {
  return (
    <ComingSoonPage
      title="Relatórios financeiros"
      icon={BarChart3}
      description="DRE, fluxo de caixa, centros de custo e prestação de contas."
    />
  );
}
