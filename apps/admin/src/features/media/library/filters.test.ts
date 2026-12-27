import { describe, expect, it } from "vitest";
import { filtersToSearch, parseLibraryFilters, toFacetParams, toListParams } from "./filters";

describe("filtros do acervo na URL", () => {
  it("URL vazia é a visão padrão; valor desconhecido é descartado; o link reabre a mesma visão", () => {
    expect(parseLibraryFilters(new URLSearchParams(""))).toEqual({});
    const f = parseLibraryFilters(new URLSearchParams("kind=PHOTO,XYZ&status=IN_REVIEW&collectionId=none&tagIds=t1,t2&uploadBatchId=b1&dir=asc&page=9"));
    expect(f).toEqual({ kind: ["PHOTO"], status: ["IN_REVIEW"], collectionId: "none", tagIds: ["t1", "t2"], uploadBatchId: "b1", dir: "asc" });
    expect(parseLibraryFilters(filtersToSearch(f))).toEqual(f);
  });

  it("a lista pede 60 por vez; as contagens levam só q e a coleção", () => {
    const f = parseLibraryFilters(new URLSearchParams("q=retiro&usage=PUBLISHABLE&archived=true&collectionId=c1&includeChildren=false"));
    expect(toListParams(f, 2)).toMatchObject({ page: 2, limit: 60, usage: "PUBLISHABLE", archived: "true" });
    expect(toFacetParams(f)).toEqual({ q: "retiro", collectionId: "c1", includeChildren: "false" });
  });
});
