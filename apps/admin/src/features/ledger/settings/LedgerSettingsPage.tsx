import { FolderTree, HandCoins, Landmark, Plug, Settings, Users } from "lucide-react";
import { EntityTabs, PageShell } from "@/components/kit";
import { AsaasIntegrationTab } from "./AsaasIntegrationTab";
import { CategoriesTab } from "./CategoriesTab";
import { ContactsTab } from "./ContactsTab";
import { CostCentersTab } from "./CostCentersTab";
import { GeneralTab } from "./GeneralTab";
import { RemittanceTab } from "./RemittanceTab";

export default function LedgerSettingsPage() {
  return (
    <PageShell title="Configurações do Financeiro" icon={Settings} description="Plano de contas, centros de custo, fornecedores e regras gerais.">
      <EntityTabs
        tabs={[
          { value: "plano", label: "Plano de contas", icon: FolderTree, content: <CategoriesTab /> },
          { value: "centros", label: "Centros de custo", icon: Landmark, content: <CostCentersTab /> },
          { value: "fornecedores", label: "Fornecedores", icon: Users, content: <ContactsTab /> },
          { value: "asaas", label: "Integração Asaas", icon: Plug, content: <AsaasIntegrationTab /> },
          { value: "repasse", label: "Repasse", icon: HandCoins, content: <RemittanceTab /> },
          { value: "geral", label: "Geral", icon: Settings, content: <GeneralTab /> },
        ]}
      />
    </PageShell>
  );
}
