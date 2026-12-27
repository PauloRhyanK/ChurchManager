import { expect, it } from "vitest";
import type { AlbumPhoto } from "../types";
import { applyOp, keyOp, undoOps } from "./curation-state";

const p = (id: string, over: Partial<AlbumPhoto> = {}) => ({ id, highlight: false, excluded: false, excludeReason: null, ...over }) as AlbumPhoto;

it("D alterna o destaque; X repete o último motivo e pergunta na primeira vez", () => {
  expect(keyOp("D", p("a"), null)).toEqual({ action: "HIGHLIGHT", ids: ["a"] });
  expect(keyOp("D", p("a", { highlight: true }), null)).toEqual({ action: "UNHIGHLIGHT", ids: ["a"] });
  expect(keyOp("X", p("a"), null)).toBe("ASK_REASON");
  expect(keyOp("X", p("a"), "MINOR")).toEqual({ action: "EXCLUDE", ids: ["a"], reason: "MINOR" });
  expect(keyOp("X", p("a", { excluded: true, excludeReason: "MINOR" }), "MINOR")).toEqual({ action: "RESTORE", ids: ["a"] });
});
it("Z devolve cada foto ao que era", () => {
  const before = [p("a"), p("b", { excluded: true, excludeReason: "QUALITY" })];
  expect(undoOps({ action: "EXCLUDE", ids: ["a", "b"], reason: "MINOR" }, before)).toEqual([
    { action: "RESTORE", ids: ["a"] },
    { action: "EXCLUDE", ids: ["b"], reason: "QUALITY" },
  ]);
  expect(undoOps({ action: "HIGHLIGHT", ids: ["a"] }, [p("a")])).toEqual([{ action: "UNHIGHLIGHT", ids: ["a"] }]);
});
it("desfazer não mexe em foto que a operação não mudou", () => {
  expect(undoOps({ action: "HIGHLIGHT", ids: ["a", "b"] }, [p("a", { highlight: true }), p("b")])).toEqual([{ action: "UNHIGHLIGHT", ids: ["b"] }]);
  expect(undoOps({ action: "RESTORE", ids: ["a"] }, [p("a")])).toEqual([]);
});
it("destaque e fora da oferta são independentes", () => {
  const photo = p("a", { highlight: true });
  expect(applyOp(photo, { action: "EXCLUDE", ids: ["a"], reason: "MINOR" })).toMatchObject({ highlight: true, excluded: true, excludeReason: "MINOR" });
  expect(applyOp(photo, { action: "UNHIGHLIGHT", ids: ["b"] })).toBe(photo);
});
