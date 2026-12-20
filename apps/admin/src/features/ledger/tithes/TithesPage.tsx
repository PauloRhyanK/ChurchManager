import { ClipboardList, HandCoins, Users, Zap } from "lucide-react";
import { EntityTabs, PageShell } from "@/components/kit";
import { ContributorsTab } from "./ContributorsTab";
import { CountsTab } from "./CountsTab";
import { QuickTab } from "./QuickTab";

export default function TithesPage() {
  return (
    <PageShell title="Dízimos e ofertas" icon={HandCoins} description="Lançamento rápido, contagem de culto e informes dos contribuintes.">
      <EntityTabs
        tabs={[
          { value: "lancar", label: "Lançar", icon: Zap, content: <QuickTab /> },
          { value: "contagens", label: "Contagens", icon: ClipboardList, content: <CountsTab /> },
          { value: "contribuintes", label: "Contribuintes", icon: Users, content: <ContributorsTab /> },
        ]}
      />
    </PageShell>
  );
}
