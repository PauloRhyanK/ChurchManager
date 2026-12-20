import { Cake } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function BirthdaysPage() {
  return (
    <ComingSoonPage
      title="Aniversariantes"
      icon={Cake}
      description="Aniversários de nascimento e de casamento do período."
    />
  );
}
