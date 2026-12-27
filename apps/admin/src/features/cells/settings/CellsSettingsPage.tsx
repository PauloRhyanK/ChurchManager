import { BookOpen, Network, Settings } from "lucide-react";
import { EntityTabs, PageShell } from "@/components/kit";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { LessonsTab } from "./LessonsTab";
import { StructureTab } from "./StructureTab";

/** `/celulas/configuracoes`: estrutura (redes e supervisões) e lições. */
export default function CellsSettingsPage() {
  const { can } = usePermissions();
  const canEdit = can("CELLS", "EDIT");
  return (
    <PageShell title="Configurações de células" description="Estrutura das redes e supervisões e lições da igreja." icon={Settings}>
      <EntityTabs
        tabs={[
          { value: "estrutura", label: "Estrutura", icon: Network, content: <StructureTab canEdit={canEdit} /> },
          { value: "licoes", label: "Lições", icon: BookOpen, content: <LessonsTab canEdit={canEdit} /> },
        ]}
      />
    </PageShell>
  );
}
