import { Settings2 } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function MembersSettingsPage() {
  return (
    <ComingSoonPage
      title="Configurações de pessoas"
      icon={Settings2}
      description="Cargos, situações, campos personalizados e termos."
    />
  );
}
