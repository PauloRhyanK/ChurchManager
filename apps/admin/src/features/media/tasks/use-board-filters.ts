import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { TASK_FILTERS, type BoardParams, type TaskFilter } from "./api";

/** "Para eu aprovar": só do quadro, filtrado aqui; não vai para a API. */
const TO_APPROVE = "toApprove";

/** Filtros do quadro na URL, com os mesmos nomes da lista: trocar de visão mantém o filtro. */
export function useBoardFilters() {
  const [params, setParams] = useSearchParams();
  const signature = ["q", ...TASK_FILTERS].map((name) => params.get(name) ?? "").join("\n");

  const values = useMemo(() => {
    const [search, ...rest] = signature.split("\n");
    return { search, filters: Object.fromEntries(TASK_FILTERS.map((name, i) => [name, rest[i]])) as Record<TaskFilter, string> };
  }, [signature]);

  const toApprove = params.get(TO_APPROVE) === "true";

  const set = useCallback(
    (changes: Record<string, string>) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [name, value] of Object.entries(changes)) {
            if (value) next.set(name, value);
            else next.delete(name);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const query = useMemo((): BoardParams => ({ q: values.search, ...values.filters }), [values]);
  const setSearch = useCallback((q: string) => set({ q }), [set]);
  const setFilter = useCallback((name: TaskFilter, value: string) => set({ [name]: value }), [set]);
  const setToApprove = useCallback((on: boolean) => set({ [TO_APPROVE]: on ? "true" : "" }), [set]);
  const reset = useCallback(() => set({ q: "", [TO_APPROVE]: "", ...Object.fromEntries(TASK_FILTERS.map((name) => [name, ""])) }), [set]);

  return {
    ...values,
    query,
    toApprove,
    setSearch,
    setFilter,
    setToApprove,
    reset,
    hasActiveFilters: toApprove || signature.trim() !== "",
  };
}
