import { describe, expect, it } from "vitest";
import { addTagNames, neighbors, toggleSelection } from "./library-rules";

describe("regras do acervo", () => {
  it("clique marca e desmarca; Shift marca o intervalo desde o último clique", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const one = toggleSelection({ selected: [], anchor: null }, ids, "b", false);
    const range = toggleSelection(one, ids, "d", true);
    expect([one, range.selected, toggleSelection(range, ids, "c", false).selected]).toEqual([{ selected: ["b"], anchor: "b" }, ["b", "c", "d"], ["b", "d"]]);
    expect(toggleSelection({ selected: [], anchor: null }, ids, "c", true).selected).toEqual(["c"]);
  });

  it("etiqueta digitada: aparada, até 60 caracteres, sem repetir maiúscula ou acento, no máximo 20", () => {
    expect(addTagNames(["Culto"], ["  culto ", "Ação  social", "acao social", "", "x".repeat(70)])).toEqual(["Culto", "Ação social", "x".repeat(60)]);
    expect(addTagNames(Array.from({ length: 20 }, (_, i) => `t${i}`), ["mais uma"])).toHaveLength(20);
  });

  it("anterior e próximo seguem a lista de onde a pessoa veio", () => {
    expect([neighbors(["a", "b", "c"], "b"), neighbors(["a", "b", "c"], "a"), neighbors([], "x")])
      .toEqual([{ prev: "a", next: "c" }, { prev: null, next: "b" }, { prev: null, next: null }]);
  });
});
