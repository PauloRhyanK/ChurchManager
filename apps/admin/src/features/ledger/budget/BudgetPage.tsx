import { Target } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function BudgetPage() {
  return (
    <ComingSoonPage
      title="Orçamento"
      icon={Target}
      description="Previsto × realizado por categoria e centro de custo."
    />
  );
}
