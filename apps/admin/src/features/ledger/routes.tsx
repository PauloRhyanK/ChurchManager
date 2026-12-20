import { Navigate, Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import { PermissionRoute } from "@/routes/PermissionRoute";
import EntriesPage from "./entries/EntriesPage";
import TithesPage from "./tithes/TithesPage";
import PayablesPage from "./payables/PayablesPage";
import AccountsPage from "./accounts/AccountsPage";
import ReconciliationPage from "./reconciliation/ReconciliationPage";
import BudgetPage from "./budget/BudgetPage";
import LedgerReportsPage from "./reports/LedgerReportsPage";
import Financial from "@/pages/Financial";
import LedgerSettingsPage from "./settings/LedgerSettingsPage";

/**
 * Rotas internas de Financeiro, relativas a "/financeiro". O `AppRoutes` monta este
 * componente em "/financeiro/*", já dentro do login e da permissão FINANCIAL.
 */
export default function LedgerRoutes() {
  return (
    <Routes>
      {/* Enquanto a visão geral (./overview/OverviewPage) for marcador, o índice abre as cotas.
          Quando ela existir, troque o Navigate por <OverviewPage />. */}
      <Route index element={<Navigate to="cotas" replace />} />
      <Route path="lancamentos" element={<EntriesPage />} />
      <Route path="dizimos" element={<TithesPage />} />
      <Route path="agenda" element={<PayablesPage />} />
      <Route path="contas" element={<AccountsPage />} />
      <Route path="conciliacao" element={<ReconciliationPage />} />
      <Route path="orcamento" element={<BudgetPage />} />
      <Route path="relatorios" element={<LedgerReportsPage />} />
      {/* Cotas e campanhas: a tela atual do Asaas, sem mudança. */}
      <Route path="cotas" element={<Financial />} />
      <Route element={<PermissionRoute module="FINANCIAL_ADMIN" />}>
        <Route path="configuracoes" element={<LedgerSettingsPage />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
