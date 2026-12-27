import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import MembersListPage from "./list/MembersListPage";
import VisitorsPage from "./visitors/VisitorsPage";
import BirthdaysPage from "./birthdays/BirthdaysPage";
import ImportMembersPage from "./import/ImportMembersPage";
import DuplicatesPage from "./duplicates/DuplicatesPage";
import MembersReportsPage from "./reports/MembersReportsPage";
import MembersSettingsPage from "./settings/MembersSettingsPage";
import CardsPage from "./cards/CardsPage";
import FaceTestPage from "./face/FaceTestPage";
import FacePresencePage from "./face/FacePresencePage";
import SiteRequestsPage from "./site-requests/SiteRequestsPage";
import MemberProfilePage from "./profile/MemberProfilePage";

/**
 * Rotas internas de Pessoas, relativas a "/pessoas". O `AppRoutes` monta este
 * componente em "/pessoas/*", já dentro do login e da permissão MEMBERS.
 */
export default function MembersRoutes() {
  return (
    <Routes>
      <Route index element={<MembersListPage />} />
      <Route path="visitantes" element={<VisitorsPage />} />
      <Route path="aniversariantes" element={<BirthdaysPage />} />
      <Route path="importar" element={<ImportMembersPage />} />
      <Route path="duplicados" element={<DuplicatesPage />} />
      <Route path="pedidos-do-site" element={<SiteRequestsPage />} />
      <Route path="carteirinhas" element={<CardsPage />} />
      <Route path="relatorios" element={<MembersReportsPage />} />
      <Route path="configuracoes" element={<MembersSettingsPage />} />
      <Route path="reconhecimento-teste" element={<FaceTestPage />} />
      <Route path="presenca-rosto" element={<FacePresencePage />} />
      {/* Ficha: depois das rotas fixas (o React Router prefere o segmento fixo). */}
      <Route path=":id" element={<MemberProfilePage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
