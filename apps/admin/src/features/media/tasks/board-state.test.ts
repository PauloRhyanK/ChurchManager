import { describe, expect, it } from "vitest";
import { allowedTargets, BOARD_COLUMNS, canApplyServerBoard, dropAnchor, moveCardLocally, needsReasonUpFront } from "./board-state";
import type { MediaTaskStatus, TaskBoard, TaskCard } from "./types";

const board = (cols: Partial<Record<MediaTaskStatus, string[]>>): TaskBoard => ({
  columns: BOARD_COLUMNS.map((status) => {
    const cards = (cols[status] ?? []).map((id) => ({ id, status }) as TaskCard);
    return { status, total: cards.length, cards };
  }),
});
const ids = (b: TaskBoard, status: MediaTaskStatus) => b.columns.find((c) => c.status === status)!.cards.map((c) => c.id);

describe("quadro na tela", () => {
  it("põe o cartão depois da âncora, ou no topo com null", () => {
    const b = moveCardLocally(board({ TODO: ["a", "b"], IN_PROGRESS: ["c", "d"] }), "a", "IN_PROGRESS", "c");
    expect([ids(b, "TODO"), ids(b, "IN_PROGRESS")]).toEqual([["b"], ["c", "a", "d"]]);
    expect(ids(moveCardLocally(b, "d", "IN_PROGRESS", null), "IN_PROGRESS")).toEqual(["d", "c", "a"]);
  });

  it("acerta a situação do cartão e as contagens, sem mexer no quadro anterior", () => {
    const before = board({ TODO: ["a"], PUBLISHED: ["p"] });
    before.columns[5].total = 40; // só as 20 mais recentes vêm em `cards`
    const after = moveCardLocally(before, "a", "PUBLISHED", null);
    expect(after.columns[5].cards[0]).toMatchObject({ id: "a", status: "PUBLISHED" });
    expect([after.columns[0].total, after.columns[5].total]).toEqual([0, 41]);
    expect(ids(before, "TODO")).toEqual(["a"]);
  });

  it("a atualização de 30 s espera o arraste e o movimento pendente", () => {
    const states = [
      { dragging: true, pendingMoves: 0 },
      { dragging: false, pendingMoves: 1 },
      { dragging: false, pendingMoves: 0 },
    ];
    expect(states.map(canApplyServerBoard)).toEqual([false, false, true]);
  });

  it("destinos por papel espelham a tabela da API", () => {
    const card = (status: MediaTaskStatus, canAct = true) => ({ status, canAct });
    const [volunteer, team, admin] = [
      { isTeam: false, isAdmin: false },
      { isTeam: true, isAdmin: false },
      { isTeam: true, isAdmin: true },
    ];
    expect(allowedTargets(card("TODO", false), admin)).toEqual([]);
    expect(allowedTargets(card("TODO"), volunteer)).toEqual(["TODO", "IN_PROGRESS"]);
    expect(allowedTargets(card("IN_PROGRESS"), team)).toEqual(["TODO", "IN_PROGRESS", "APPROVED"]);
    expect(allowedTargets(card("APPROVED"), team)).toEqual(["APPROVED", "PUBLISHED"]);
    expect(allowedTargets(card("TODO"), admin)).toEqual(["TODO", "IN_PROGRESS", "IN_APPROVAL", "CHANGES_REQUESTED", "APPROVED"]);
    expect(allowedTargets(card("PUBLISHED"), team)).toEqual([]);
  });

  it("pede o motivo antes nos movimentos à força; Aprovado vindo de Em produção tenta direto", () => {
    expect(needsReasonUpFront("TODO", "IN_APPROVAL")).toBe(true);
    expect(needsReasonUpFront("TODO", "APPROVED")).toBe(true);
    expect(needsReasonUpFront("IN_PROGRESS", "APPROVED")).toBe(false);
    expect(needsReasonUpFront("PUBLISHED", "APPROVED")).toBe(false);
    expect(needsReasonUpFront("IN_APPROVAL", "IN_APPROVAL")).toBe(false);
  });

  it("âncora do soltar: acima ou abaixo do cartão apontado, fim da coluna sem cartão", () => {
    expect(dropAnchor(["a", "b", "c"], "x", "b", true)).toBe("b");
    expect(dropAnchor(["a", "b", "c"], "x", "b", false)).toBe("a");
    expect(dropAnchor(["a", "b", "c"], "x", "a", false)).toBeNull();
    expect(dropAnchor(["a", "b", "c"], "b", "c", false)).toBe("a"); // o próprio cartão não conta
    expect(dropAnchor(["a", "b"], "x", null, false)).toBe("b");
    expect(dropAnchor([], "x", null, true)).toBeNull();
  });
});
