import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ComingSoonPage } from "@/components/kit";
import NotFound from "@/pages/NotFound";
import BoardPage from "./BoardPage";
import { TASKS_PATH } from "./paths";
import TaskCalendarPage from "./TaskCalendarPage";
import TaskListPage from "./TaskListPage";

/** `?requestId=` (o link do pedido aceito) é filtro da lista, não do quadro. */
function BoardOrRequestList() {
  const { search } = useLocation();
  if (new URLSearchParams(search).has("requestId")) return <Navigate to={{ pathname: `${TASKS_PATH}/lista`, search }} replace />;
  return <BoardPage />;
}

/** Rotas das demandas, relativas a "/midia/demandas". */
export default function TasksRoutes() {
  return (
    <Routes>
      <Route index element={<BoardOrRequestList />} />
      <Route path="lista" element={<TaskListPage />} />
      <Route path="calendario" element={<TaskCalendarPage />} />
      <Route path=":id" element={<ComingSoonPage title="Demanda" />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
