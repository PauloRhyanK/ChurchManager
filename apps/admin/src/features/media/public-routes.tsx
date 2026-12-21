import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import BriefingPage from "./public/briefing/BriefingPage";
import RequestTrackingPage from "./public/request/RequestTrackingPage";

/**
 * Páginas públicas da Mídia, relativas a "/p", fora do login. Todo endereço leva a igreja:
 * "/p/:slug/...". Vazio por enquanto: as etapas 2, 4 e 5 acrescentam aqui as suas rotas
 * `:slug/…`, sem tocar no `AppRoutes`.
 */
export default function MediaPublicRoutes() {
  return (
    <Routes>
      <Route path=":slug/briefing" element={<BriefingPage />} />
      <Route path=":slug/pedido/:token" element={<RequestTrackingPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
