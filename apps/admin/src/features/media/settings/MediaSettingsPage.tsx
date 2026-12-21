import { Settings } from "lucide-react";
import { EntityTabs, PageShell } from "@/components/kit";
import { useMediaAccess } from "../access";
import { mediaSettingsTabs } from "./tabs";

/** `/midia/configuracoes`: tipos de peça e briefing. Quem só tem VIEW lê, sem ações de escrita. */
export default function MediaSettingsPage() {
  const { isAdmin } = useMediaAccess();
  return (
    <PageShell
      title="Configurações de mídia"
      description="Tipos de peça, aprovação e formulário público de briefing."
      icon={Settings}
      back={{ to: "/midia", label: "Mídia" }}
    >
      <EntityTabs tabs={mediaSettingsTabs(isAdmin)} />
    </PageShell>
  );
}
