import { HeartHandshake } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function MyCellPage() {
  return (
    <ComingSoonPage
      title="Minha célula"
      icon={HeartHandshake}
      description="Sua célula: participantes e lançamento da reunião."
    />
  );
}
