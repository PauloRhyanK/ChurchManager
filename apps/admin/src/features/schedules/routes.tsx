import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import SchedulesPage from "./list/SchedulesPage";
import GridPage from "./grid/GridPage";
import MySchedulesPage from "./mine/MySchedulesPage";
import VolunteersPage from "./volunteers/VolunteersPage";
import MinistriesPage from "./ministries/MinistriesPage";
import HealthPage from "./health/HealthPage";
import SwapsPage from "./swaps/SwapsPage";
import TeamsPage from "./teams/TeamsPage";
import CheckinPage from "./checkin/CheckinPage";
import SchedulesReportsPage from "./reports/SchedulesReportsPage";
import SchedulesSettingsPage from "./settings/SchedulesSettingsPage";

/**
 * Rotas internas de Escalas, relativas a "/escalas". O `AppRoutes` monta este
 * componente em "/escalas/*", já dentro do login e da permissão SCHEDULES.
 */
export default function SchedulesRoutes() {
  return (
    <Routes>
      <Route index element={<SchedulesPage />} />
      <Route path="montar" element={<GridPage />} />
      <Route path="minhas" element={<MySchedulesPage />} />
      <Route path="voluntarios" element={<VolunteersPage />} />
      <Route path="ministerios" element={<MinistriesPage />} />
      <Route path="saude" element={<HealthPage />} />
      <Route path="trocas" element={<SwapsPage />} />
      <Route path="times" element={<TeamsPage />} />
      <Route path="checkin" element={<CheckinPage />} />
      <Route path="relatorios" element={<SchedulesReportsPage />} />
      <Route path="configuracoes" element={<SchedulesSettingsPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
