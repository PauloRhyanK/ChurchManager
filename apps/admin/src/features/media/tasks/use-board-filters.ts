import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { TASK_FILTERS, type BoardParams, type TaskFilter } from "./api";

/** Filtros do quadro na URL, com os mesmos nomes da lista: trocar de visão mantém o filtro. */
export function useBoardFilters() {
  const [params, setParams] = useSearchParams();
  const signature = ["q", ...TASK_FILTERS].map((name) => params.get(name) ?? "").join("\n");

  const values = useMemo(() => {
    const [search, ...rest] = signature.split("\n");
    return { search, filters: Object.fromEntries(TASK_FILTERS.map((name, i) => [name, rest[i]])) as Record<TaskFilter, string> };
  }, [signature]);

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
  const reset = useCallback(() => set({ q: "", ...Object.fromEntries(TASK_FILTERS.map((name) => [name, ""])) }), [set]);

  return { ...values, query, setSearch, setFilter, reset, hasActiveFilters: signature.trim() !== "" };
}
