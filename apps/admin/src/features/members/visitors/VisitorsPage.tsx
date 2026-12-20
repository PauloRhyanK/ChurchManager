import { UserPlus } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function VisitorsPage() {
  return (
    <ComingSoonPage
      title="Visitantes e novos convertidos"
      icon={UserPlus}
      description="Acompanhamento de visitantes até a membresia."
    />
  );
}
