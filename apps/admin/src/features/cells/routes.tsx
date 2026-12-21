import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import CellsPage from "./list/CellsPage";
import CellDetailPage from "./detail/CellDetailPage";
import MeetingFormPage from "./meeting/MeetingFormPage";
import MyCellPage from "./mine/MyCellPage";
import GeneralCalendarPage from "./calendar/GeneralCalendarPage";
import SupervisionPage from "./supervision/SupervisionPage";
import ConsolidationPage from "./consolidation/ConsolidationPage";
import CellsReportsPage from "./reports/CellsReportsPage";
import CellsSettingsPage from "./settings/CellsSettingsPage";

/**
 * Rotas internas de Células, relativas a "/celulas". O `AppRoutes` monta este
 * componente em "/celulas/*", já dentro do login e da permissão CELLS.
 */
export default function CellsRoutes() {
  return (
    <Routes>
      <Route index element={<CellsPage />} />
      <Route path="minha" element={<MyCellPage />} />
      <Route path="calendario" element={<GeneralCalendarPage />} />
      <Route path="supervisao" element={<SupervisionPage />} />
      <Route path="consolidacao" element={<ConsolidationPage />} />
      <Route path="relatorios" element={<CellsReportsPage />} />
      <Route path="configuracoes" element={<CellsSettingsPage />} />
      <Route path=":id" element={<CellDetailPage />} />
      <Route path=":id/frequencia/nova" element={<MeetingFormPage />} />
      <Route path=":id/frequencia/:mid" element={<MeetingFormPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
