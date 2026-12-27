import { Route, Routes } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import ApprovalPage from "./public/approval/ApprovalPage";
import BriefingPage from "./public/briefing/BriefingPage";
import RequestTrackingPage from "./public/request/RequestTrackingPage";
import UploadPage from "./public/upload/UploadPage";

/**
 * Páginas públicas da Mídia, relativas a "/p", fora do login. Todo endereço leva a igreja:
 * "/p/:slug/...". Cada etapa acrescenta aqui as suas rotas `:slug/…`, sem tocar no `AppRoutes`.
 */
export default function MediaPublicRoutes() {
  return (
    <Routes>
      <Route path=":slug/briefing" element={<BriefingPage />} />
      <Route path=":slug/pedido/:token" element={<RequestTrackingPage />} />
      <Route path=":slug/enviar/:token" element={<UploadPage />} />
      <Route path=":slug/aprovacao/:token" element={<ApprovalPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
