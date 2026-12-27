import { useQuery } from "@tanstack/react-query";
import { BarChart3, Clapperboard, LayoutDashboard, Link2, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { EntityTabs, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { useMediaAccess } from "../access";
import { InsightsTab } from "../insights/InsightsTab";
import { mediaSettingsApi, mediaSettingsKeys } from "../settings/api";
import { NewTaskSheet } from "../tasks/NewTaskSheet";
import { TASKS_PATH } from "../tasks/paths";
import { OverviewTab } from "./OverviewTab";

/** `/midia`: o resumo do dia e, para a coordenação, os indicadores. */
export default function MediaHomePage() {
  const { can } = usePermissions();
  const { isTeam, isAdmin } = useMediaAccess();
  const coordination = can("MEDIA_ADMIN", "VIEW");
  // Criar demanda pede o módulo Mídia, que a coordenação pode não ter.
  const canCreate = (isTeam || isAdmin) && can("MEDIA", "VIEW");
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // Buscado antes do clique: o navegador só deixa copiar logo depois dele.
  const workflow = useQuery({ queryKey: mediaSettingsKeys.workflow, queryFn: mediaSettingsApi.workflow, enabled: coordination });

  async function copyBriefing() {
    try {
      await navigator.clipboard.writeText(workflow.data!.briefingUrl);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar o link.");
    }
  }

  return (
    <PageShell
      title="Mídia"
      icon={Clapperboard}
      actions={
        (coordination || canCreate) && (
          <>
            {coordination && (
              <Button variant="outline" className="gap-2" disabled={!workflow.data} onClick={() => void copyBriefing()}>
                <Link2 className="h-4 w-4" aria-hidden="true" /> Link do briefing
              </Button>
            )}
            {canCreate && (
              <Button className="gap-2" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Nova demanda
              </Button>
            )}
          </>
        )
      }
    >
      <EntityTabs
        tabs={[
          { value: "geral", label: "Visão geral", icon: LayoutDashboard, content: <OverviewTab /> },
          { value: "indicadores", label: "Indicadores", icon: BarChart3, content: <InsightsTab />, hidden: !coordination },
        ]}
      />
      {canCreate && <NewTaskSheet open={creating} onOpenChange={setCreating} onCreated={(id) => navigate(`${TASKS_PATH}/${id}`)} />}
    </PageShell>
  );
}
