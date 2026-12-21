import { Route, Routes } from "react-router-dom";
import { ClipboardList, Clapperboard, Images, KanbanSquare, Settings } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";
import NotFound from "@/pages/NotFound";
import { PermissionRoute } from "@/routes/PermissionRoute";
import AssetDetailPage from "./library/AssetDetailPage";
import LibraryPage from "./library/LibraryPage";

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
        <Route
          path="pedidos"
          element={<ComingSoonPage title="Pedidos" icon={ClipboardList} description="Triagem dos pedidos de material recebidos." />}
        />
        <Route
          path="configuracoes"
          element={<ComingSoonPage title="Configurações de mídia" icon={Settings} description="Regras, coleções e fila de processamento." />}
        />
      </Route>
      <Route
        path="demandas"
        element={<ComingSoonPage title="Demandas" icon={KanbanSquare} description="Quadro de tarefas da equipe de mídia." />}
      />
      <Route path="acervo" element={<LibraryPage />} />
      <Route path="acervo/:id" element={<AssetDetailPage />} />
      <Route element={<PermissionRoute module="MEDIA_PHOTOS" />}>
        <Route
          path="fotos"
          element={<ComingSoonPage title="Fotos do culto" icon={Images} description="Álbuns de fotos do culto: envio e curadoria." />}
        />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
