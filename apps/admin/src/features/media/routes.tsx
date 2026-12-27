import { Route, Routes } from "react-router-dom";
import { Clapperboard } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";
import NotFound from "@/pages/NotFound";
import { PermissionRoute } from "@/routes/PermissionRoute";
import DeliverableViewerPage from "./approvals/DeliverableViewerPage";
import AssetDetailPage from "./library/AssetDetailPage";
import LibraryPage from "./library/LibraryPage";
import MediaSettingsPage from "./settings/MediaSettingsPage";
import AlbumPage from "./photos/album/AlbumPage";
import AlbumsPage from "./photos/list/AlbumsPage";
import PeoplePage from "./photos/faces/PeoplePage";
import RequestsPage from "./requests/RequestsPage";
import TasksRoutes from "./tasks/routes";
import ReceivedBatchPage from "./upload-links/ReceivedBatchPage";
import ReceivedPage from "./upload-links/ReceivedPage";
import UploadLinkPosterPage from "./upload-links/UploadLinkPosterPage";
import UploadLinksPage from "./upload-links/UploadLinksPage";

/**
 * Rotas internas de Mídia, relativas a "/midia". O `AppRoutes` monta este componente em
 * "/midia/*", já dentro do login e de qualquer um dos três módulos de Mídia. Cada etapa troca
 * o marcador da sua tela pela real (o acervo vira o envio na etapa 1).
 */
export default function MediaRoutes() {
  return (
    <Routes>
      <Route
        index
        element={<ComingSoonPage title="Visão geral" icon={Clapperboard} description="Resumo do que a equipe de mídia tem em andamento." />}
      />
      <Route element={<PermissionRoute module="MEDIA_ADMIN" />}>
        <Route path="pedidos" element={<RequestsPage />} />
        <Route path="pedidos/:id" element={<RequestsPage />} />
        <Route path="configuracoes" element={<MediaSettingsPage />} />
      </Route>
      <Route path="acervo" element={<LibraryPage />} />
      <Route path="acervo/:id" element={<AssetDetailPage />} />
      <Route path="demandas/*" element={<TasksRoutes />} />
      <Route element={<PermissionRoute module="MEDIA" />}>
        <Route path="acervo/links" element={<UploadLinksPage />} />
        <Route path="acervo/links/:id/cartaz" element={<UploadLinkPosterPage />} />
        <Route path="acervo/recebidos" element={<ReceivedPage />} />
        <Route path="acervo/recebidos/:id" element={<ReceivedBatchPage />} />
      </Route>
      <Route element={<PermissionRoute module={["MEDIA_PHOTOS", "MEDIA_ADMIN"]} />}>
        <Route path="fotos" element={<AlbumsPage />} />
        <Route path="fotos/pessoas" element={<PeoplePage />} />
        <Route path="fotos/:id" element={<AlbumPage />} />
      </Route>
      <Route path="demandas/:id/versao/:did" element={<DeliverableViewerPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
