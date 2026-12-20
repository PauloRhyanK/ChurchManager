import { UsersRound } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function VolunteersPage() {
  return (
    <ComingSoonPage
      title="Voluntários"
      icon={UsersRound}
      description="Funções, disponibilidade e bloqueios de cada voluntário."
    />
  );
}
