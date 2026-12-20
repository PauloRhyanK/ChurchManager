import { ListChecks } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function MinistriesPage() {
  return (
    <ComingSoonPage
      title="Ministérios e funções"
      icon={ListChecks}
      description="Funções de cada ministério e times fixos."
    />
  );
}
