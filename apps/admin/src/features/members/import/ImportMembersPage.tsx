import { Upload } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function ImportMembersPage() {
  return (
    <ComingSoonPage
      title="Importar planilha"
      icon={Upload}
      description="Cadastro em massa a partir de planilha, com mesclagem."
    />
  );
}
