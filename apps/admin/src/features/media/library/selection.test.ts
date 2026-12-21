import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MediaAsset } from "../types";
import { useAssetSelection } from "./selection";

const asset = (id: string) => ({ id }) as MediaAsset;

describe("seleção do acervo", () => {
  it("trocar de filtros limpa a seleção, mesmo ao voltar para os filtros de antes", () => {
    const { result, rerender } = renderHook(({ view }) => useAssetSelection(view), { initialProps: { view: "A" } });
    act(() => result.current.set([asset("a"), asset("b")]));
    expect(result.current.ids).toEqual(["a", "b"]);

    rerender({ view: "B" });
    expect(result.current.ids).toEqual([]);
    rerender({ view: "A" });
    expect(result.current.ids).toEqual([]);
  });
});
