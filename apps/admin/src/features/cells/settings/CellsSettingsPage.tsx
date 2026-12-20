import { Settings2 } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function CellsSettingsPage() {
  return (
    <ComingSoonPage
      title="Configurações de células"
      icon={Settings2}
      description="Redes, supervisões, papéis e recesso."
    />
  );
}
