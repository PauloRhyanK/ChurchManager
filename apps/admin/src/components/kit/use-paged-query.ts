import { keepPreviousData, useQuery, type QueryKey } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type { DateRange } from "@/lib/format";

/** Resposta de toda listagem paginada da API (`apps/api/src/common/pagination.ts`). */
export interface Paged<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export type SortOrder = "asc" | "desc";

export interface SortState {
  key: string;
  order: SortOrder;
}

/** O que vai para a função de busca: página, limite, busca, ordenação e os filtros do módulo. */
export type PagedParams<F extends string = string> = {
  page: number;
  limit: number;
  /** Busca já aparada; ausente quando vazia. */
  q?: string;
  /** Chave de ordenação (o `sortKey`/`id` da coluna). */
  sort?: string;
  order?: SortOrder;
} & Partial<Record<F, string>>;

export interface UsePagedQueryOptions<T, F extends string> {
  /** Prefixo da chave do React Query (ex.: ["members", "list"]). Os parâmetros entram no fim. */
  queryKey: QueryKey;
  queryFn: (params: PagedParams<F>) => Promise<Paged<T>>;
  /** Filtros do módulo, lidos e gravados na URL com o mesmo nome (ex.: ["status", "from", "to"]). */
  filters?: readonly F[];
  /** Valores quando o filtro não está na URL (ex.: período = mês atual). */
  defaultFilters?: Partial<Record<F, string>>;
  /** Padrão: 20. */
  defaultLimit?: number;
  defaultSort?: SortState;
  /** Prefixo dos parâmetros na URL, para duas listas na mesma página (ex.: "contrib_"). */
  paramPrefix?: string;
  enabled?: boolean;
}

export const PAGE_LIMIT_OPTIONS = [10, 20, 50, 100] as const;

function positiveInt(value: string | null, fallback: number) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Lista paginada no servidor com o estado na URL (`?page=2&limit=20&q=ana&status=ACTIVE`):
 * voltar, recarregar e compartilhar o link mantêm a mesma visão. Mudar busca, filtro ou
 * limite volta para a página 1. Espalhe `tableProps` no `DataTable`.
 */
export function usePagedQuery<T, F extends string = never>(options: UsePagedQueryOptions<T, F>) {
  const {
    queryKey,
    queryFn,
    filters = [] as readonly F[],
    defaultFilters = {} as Partial<Record<F, string>>,
    defaultLimit = 20,
    defaultSort,
    paramPrefix = "",
    enabled = true,
  } = options;
  const [searchParams, setSearchParams] = useSearchParams();
  const key = useCallback((name: string) => `${paramPrefix}${name}`, [paramPrefix]);

  const page = positiveInt(searchParams.get(key("page")), 1);
  const limit = Math.min(100, positiveInt(searchParams.get(key("limit")), defaultLimit));
  const q = searchParams.get(key("q"))?.trim() ?? "";
  const sortKey = searchParams.get(key("sort")) ?? defaultSort?.key;
  const sortOrderRaw = searchParams.get(key("order"));
  const sortOrder: SortOrder | undefined =
    sortOrderRaw === "asc" || sortOrderRaw === "desc" ? sortOrderRaw : defaultSort?.order;

  const filterValues = {} as Record<F, string>;
  for (const f of filters) {
    // Parâmetro presente e vazio = "sem filtro" escolhido de propósito (vale mais que o padrão).
    filterValues[f] = searchParams.has(key(f)) ? (searchParams.get(key(f)) ?? "") : (defaultFilters[f] ?? "");
  }
  const filtersSignature = filters.map((f) => `${f}=${filterValues[f]}`).join("&");

  const params = useMemo(() => {
    const out: Record<string, unknown> = { page, limit };
    if (q) out.q = q;
    if (sortKey) {
      out.sort = sortKey;
      out.order = sortOrder ?? "asc";
    }
    for (const f of filters) if (filterValues[f]) out[f] = filterValues[f];
    return out as PagedParams<F>;
    // filtersSignature resume filterValues.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, limit, q, sortKey, sortOrder, filtersSignature]);

  const update = useCallback(
    (changes: Record<string, string | number | null | undefined>, resetPage = true) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [name, value] of Object.entries(changes)) {
            const isFilter = (filters as readonly string[]).includes(name);
            const fallback = isFilter ? (defaultFilters[name as F] ?? "") : "";
            const text = value == null ? "" : String(value);
            if (text === fallback) next.delete(key(name));
            else next.set(key(name), text);
          }
          if (resetPage) next.delete(key("page"));
          return next;
        },
        { replace: true },
      );
    },
    // defaultFilters e filters costumam ser literais recriados a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setSearchParams, key, filtersSignature],
  );

  const setPage = useCallback((next: number) => update({ page: next <= 1 ? null : next }, false), [update]);
  const setLimit = useCallback(
    (next: number) => update({ limit: next === defaultLimit ? null : next }),
    [update, defaultLimit],
  );
  const setSearch = useCallback((text: string) => update({ q: text.trim() || null }), [update]);
  const setFilter = useCallback((name: F, value: string) => update({ [name]: value }), [update]);
  const setFilters = useCallback((values: Partial<Record<F, string>>) => update(values), [update]);
  const setPeriod = useCallback(
    (range: DateRange, names: { from: F; to: F } = { from: "from" as F, to: "to" as F }) =>
      update({ [names.from]: range.from, [names.to]: range.to }),
    [update],
  );
  const setSort = useCallback(
    (sort: SortState | null) =>
      update(sort ? { sort: sort.key, order: sort.order } : { sort: null, order: null }, false),
    [update],
  );
  const reset = useCallback(() => {
    const cleared: Record<string, null> = { q: null, sort: null, order: null, limit: null };
    for (const f of filters) cleared[f] = null;
    update(cleared);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [update, filtersSignature]);

  const query = useQuery({
    queryKey: [...queryKey, params],
    queryFn: () => queryFn(params),
    placeholderData: keepPreviousData,
    enabled,
  });

  const hasActiveFilters = q !== "" || filters.some((f) => filterValues[f] !== (defaultFilters[f] ?? ""));
  const sort: SortState | null = sortKey ? { key: sortKey, order: sortOrder ?? "asc" } : null;

  return {
    query,
    params,
    page,
    limit,
    search: q,
    filters: filterValues,
    sort,
    hasActiveFilters,
    setPage,
    setLimit,
    setSearch,
    setFilter,
    setFilters,
    setPeriod,
    setSort,
    reset,
    /** Espalhe no `<DataTable {...table.tableProps} />`. */
    tableProps: {
      data: query.data,
      isLoading: query.isLoading,
      isFetching: query.isFetching,
      error: query.error,
      onRetry: () => void query.refetch(),
      onPageChange: setPage,
      onLimitChange: setLimit,
      sort,
      onSortChange: setSort,
    },
  };
}

export type PagedQueryResult<T, F extends string = never> = ReturnType<typeof usePagedQuery<T, F>>;
