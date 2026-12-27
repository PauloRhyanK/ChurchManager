import { Settings } from "lucide-react";
import { EntityTabs, PageShell } from "@/components/kit";
import { useMediaAccess } from "../access";
import { mediaSettingsTabs } from "./tabs";

/** `/midia/configuracoes`: tipos de peça, briefing, fotos e regras. Quem só tem VIEW lê, sem ações de escrita. */
export default function MediaSettingsPage() {
  const { isAdmin } = useMediaAccess();
  return (
    <PageShell
      title="Configurações de mídia"
      description="Tipos de peça, aprovação, formulário público de briefing e regras automáticas."
      icon={Settings}
      back={{ to: "/midia", label: "Mídia" }}
    >
      <EntityTabs tabs={mediaSettingsTabs(isAdmin)} />
    </PageShell>
  );
}
