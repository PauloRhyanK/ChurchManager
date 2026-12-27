import { useCallback } from "react";
import { useLocation, useNavigate, type Location } from "react-router-dom";

export const TASKS_PATH = "/midia/demandas";

/** O que o cartão aberto guarda no histórico: a visão que fica por baixo dele. */
export type TaskLocationState = { background?: Location } | null;

/** Abre o cartão por cima da visão atual. */
export function useOpenTask(): (id: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (id: string) => navigate(`${TASKS_PATH}/${id}`, { state: { background: location } satisfies TaskLocationState }),
    [navigate, location],
  );
}
