import { IdCard } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function MemberProfilePage() {
  return (
    <ComingSoonPage
      title="Ficha da pessoa"
      icon={IdCard}
      description="Ficha completa em abas: dados, família, vida eclesiástica e mais."
      back={{ to: "/pessoas", label: "Membros" }}
    />
  );
}
