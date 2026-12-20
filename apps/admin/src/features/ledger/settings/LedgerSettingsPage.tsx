import { Settings2 } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function LedgerSettingsPage() {
  return (
    <ComingSoonPage
      title="Configurações do financeiro"
      icon={Settings2}
      description="Plano de contas, centros de custo, fornecedores e formas de pagamento."
    />
  );
}
