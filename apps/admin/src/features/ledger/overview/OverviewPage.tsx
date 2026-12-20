import { Wallet } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function OverviewPage() {
  return (
    <ComingSoonPage
      title="Visão geral do financeiro"
      icon={Wallet}
      description="Saldos, receitas × despesas, a pagar e a receber."
    />
  );
}
