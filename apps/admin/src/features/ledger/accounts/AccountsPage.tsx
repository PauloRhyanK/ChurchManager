import { Landmark } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function AccountsPage() {
  return (
    <ComingSoonPage
      title="Contas e caixas"
      icon={Landmark}
      description="Contas bancárias, caixas em espécie, extrato e transferência."
    />
  );
}
