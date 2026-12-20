import { Scale } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function ReconciliationPage() {
  return (
    <ComingSoonPage
      title="Conciliação e fechamento"
      icon={Scale}
      description="Importação de extrato e fechamento do mês."
    />
  );
}
