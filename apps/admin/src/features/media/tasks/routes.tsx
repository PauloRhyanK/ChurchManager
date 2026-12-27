import { Navigate, Route, Routes, useLocation, type Location } from "react-router-dom";
import NotFound from "@/pages/NotFound";
import BoardPage from "./BoardPage";
import { TASKS_PATH, type TaskLocationState } from "./paths";
import TaskCalendarPage from "./TaskCalendarPage";
import TaskListPage from "./TaskListPage";
import TaskSheet from "./TaskSheet";

/** `?requestId=` (o link do pedido aceito) é filtro da lista, não do quadro. */
function BoardOrRequestList() {
  const { search } = useLocation();
  if (new URLSearchParams(search).has("requestId")) return <Navigate to={{ pathname: `${TASKS_PATH}/lista`, search }} replace />;
  return <BoardPage />;
}

const VIEWS = ["lista", "calendario"];

/** O que fica por baixo do cartão: a visão de onde a pessoa veio ou, no endereço aberto direto, o quadro. */
function viewBehind(location: Location): Location | null {
  const [, id, ...rest] = location.pathname.slice(TASKS_PATH.length).split("/");
  if (!id || VIEWS.includes(id) || rest.some(Boolean)) return null;
  const { background } = (location.state as TaskLocationState) ?? {};
  return background ?? { ...location, pathname: TASKS_PATH, search: "", hash: "", state: null };
}

/** Rotas das demandas, relativas a "/midia/demandas". O cartão (`:id`) abre por cima da visão. */
export default function TasksRoutes() {
  const location = useLocation();
  const behind = viewBehind(location);
  return (
    <>
      <Routes location={behind ?? location}>
        <Route index element={<BoardOrRequestList />} />
        <Route path="lista" element={<TaskListPage />} />
        <Route path="calendario" element={<TaskCalendarPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      {behind && (
        <Routes>
          <Route path=":id" element={<TaskSheet />} />
        </Routes>
      )}
    </>
  );
}
