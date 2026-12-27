import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type { MediaAssetKind, MediaAssetSource, MediaAssetUsage } from "../types";
import type { LibraryFilters, LibrarySort, LibrarySortDir, LibraryStatus } from "./types";

/** Página da grade (`limit` de `GET /assets`). */
export const LIBRARY_PAGE_SIZE = 60;

export const LIBRARY_KINDS: readonly MediaAssetKind[] = ["PHOTO", "VIDEO", "ARTWORK", "BRAND", "DOCUMENT", "AUDIO"];
export const LIBRARY_USAGES: readonly MediaAssetUsage[] = ["PUBLISHABLE", "INTERNAL", "RESTRICTED"];
export const LIBRARY_STATUSES: readonly LibraryStatus[] = ["ACTIVE", "IN_REVIEW", "REJECTED", "FAILED"];
const SOURCES: readonly MediaAssetSource[] = ["TEAM", "UPLOAD_LINK", "REQUEST", "TASK", "ALBUM"];
const SORTS: readonly LibrarySort[] = ["captured", "created", "title"];
const DIRS: readonly LibrarySortDir[] = ["asc", "desc"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type ListKey = "kind" | "status" | "usage" | "source" | "tagIds";
type TextKey =
  | "q"
  | "collectionId"
  | "ministryId"
  | "eventId"
  | "worshipServiceId"
  | "uploadLinkId"
  | "uploadBatchId"
  | "uploadedById";

/** Listas: `null` = qualquer valor (ids). */
const LISTS: Record<ListKey, readonly string[] | null> = {
  kind: LIBRARY_KINDS,
  status: LIBRARY_STATUSES,
  usage: LIBRARY_USAGES,
  source: SOURCES,
  tagIds: null,
};
const TEXTS: readonly TextKey[] = [
  "q",
  "collectionId",
  "ministryId",
  "eventId",
  "worshipServiceId",
  "uploadLinkId",
  "uploadBatchId",
  "uploadedById",
];
/** Toda chave que é filtro (o que `reset` tira da URL), mais `page`, que nunca fica nela. */
const FILTER_KEYS = [...Object.keys(LISTS), ...TEXTS, "capturedFrom", "capturedTo", "includeChildren", "archived", "sort", "dir", "page"];

const oneOf = <T extends string>(allowed: readonly T[], value: string | null): T | undefined =>
  value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;

function parseList(raw: string | null, allowed: readonly string[] | null): string[] | undefined {
  if (!raw) return undefined;
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (v && (!allowed || allowed.includes(v)) && !out.includes(v)) out.push(v);
  }
  return out.length ? out : undefined;
}

/** Lê os filtros da URL; valor desconhecido some e a página nunca entra (a grade acumula). */
export function parseLibraryFilters(sp: URLSearchParams): LibraryFilters {
  const f: Record<string, unknown> = {};
  for (const key of TEXTS) {
    const v = sp.get(key)?.trim();
    if (v) f[key] = v;
  }
  for (const [key, allowed] of Object.entries(LISTS)) {
    const v = parseList(sp.get(key), allowed);
    if (v) f[key] = v;
  }
  for (const key of ["capturedFrom", "capturedTo"] as const) {
    const v = sp.get(key)?.trim();
    if (v && DAY.test(v)) f[key] = v;
  }
  if (sp.get("includeChildren") === "false") f.includeChildren = false;
  if (sp.get("archived") === "true") f.archived = true;
  const sort = oneOf(SORTS, sp.get("sort"));
  if (sort) f.sort = sort;
  const dir = oneOf(DIRS, sp.get("dir"));
  if (dir) f.dir = dir;
  return f as LibraryFilters;
}

/** Os filtros como texto, com o nome da API: listas por vírgula, booleanos só quando fogem do padrão. */
function toTextParams(f: LibraryFilters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(f)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      if (value.length) out[key] = value.join(",");
    } else if (key === "includeChildren") {
      if (value === false) out[key] = "false";
    } else if (key === "archived") {
      if (value === true) out[key] = "true";
    } else {
      out[key] = String(value);
    }
  }
  return out;
}

export function filtersToSearch(f: LibraryFilters): URLSearchParams {
  return new URLSearchParams(toTextParams(f));
}

/** Parâmetros de `GET /assets`: a página e 60 por vez. */
export function toListParams(f: LibraryFilters, page: number): Record<string, string | number> {
  return { ...toTextParams(f), page, limit: LIBRARY_PAGE_SIZE };
}

/** Parâmetros de `GET /assets/facets`: só a busca e a coleção. */
export function toFacetParams(f: LibraryFilters): Record<string, string> {
  const all = toTextParams(f);
  const out: Record<string, string> = {};
  for (const key of ["q", "collectionId", "includeChildren"]) if (all[key] !== undefined) out[key] = all[key];
  return out;
}

/**
 * Filtros do acervo guardados na URL (o link reabre a mesma visão). Gravam com `replace: true`,
 * como o `usePagedQuery`, e mantêm na URL o que não é filtro.
 */
export function useLibraryFilters(): {
  filters: LibraryFilters;
  set(patch: Partial<LibraryFilters>): void;
  reset(): void;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  // `searchParams` só muda quando muda a busca da URL: mesmo texto, mesmo objeto de filtros.
  const filters = useMemo(() => parseLibraryFilters(searchParams), [searchParams]);

  const write = useCallback(
    (next: (prev: URLSearchParams) => LibraryFilters) =>
      setSearchParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          for (const key of FILTER_KEYS) out.delete(key);
          for (const [key, value] of filtersToSearch(next(prev))) out.set(key, value);
          return out;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  const set = useCallback(
    (patch: Partial<LibraryFilters>) => write((prev) => ({ ...parseLibraryFilters(prev), ...patch })),
    [write],
  );
  const reset = useCallback(() => write(() => ({})), [write]);

  return { filters, set, reset };
}
