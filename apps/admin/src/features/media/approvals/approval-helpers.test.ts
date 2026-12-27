import { expect, it } from "vitest";
import { describeApprovalEvent, needsComment, pairFiles, pointFromClick, stepSituation } from "./approval-helpers";

const f = (id: string, label: string | null) => ({ id, label });
const rect = { left: 100, top: 50, width: 400, height: 500 };

it("pareia pelo rótulo e, sem rótulo, pela ordem; o ponto do clique fica entre 0 e 1", () => {
  const pairs = pairFiles([f("c1", "Feed"), f("c2", null), f("c3", "Capa")], [f("p1", "story"), f("p2", null), f("p3", "feed")]);
  expect(pairs.map((p) => [p.current.id, p.previous?.id ?? null])).toEqual([
    ["c1", "p3"],
    ["c2", "p2"],
    ["c3", null],
  ]);
  expect([pointFromClick(rect, 224, 160), pointFromClick(rect, 20, 900)]).toEqual([
    { posX: 0.31, posY: 0.22 },
    { posX: 0, posY: 1 },
  ]);
});

it('"pedir ajustes" e "aprovar com ajuste" pedem um comentário; a etapa aberta e já vista aparece como "Visto"', () => {
  expect([needsComment("CHANGES_REQUESTED", 0, "  "), needsComment("APPROVED_WITH_NOTES", 2, ""), needsComment("APPROVED", 0, "")]).toEqual([
    true,
    false,
    false,
  ]);
  expect([stepSituation({ status: "OPEN", openedAt: null }), stepSituation({ status: "OPEN", openedAt: "2026-12-21T12:00:00Z" })]).toEqual([
    "Aberta",
    "Visto",
  ]);
});

it("o histórico diz quem respondeu, qual versão e por onde", () => {
  expect(
    describeApprovalEvent("DECISION", { version: 1, decision: "CHANGES_REQUESTED", via: "LINK", approverName: "Marcos Silva", onBehalf: false }, null),
  ).toBe("Marcos Silva pediu ajustes na versão 1, pelo link");
  expect(
    describeApprovalEvent("DECISION", { version: 2, decision: "APPROVED", via: "PANEL", approverName: "Marcos Silva", onBehalf: true }, "Ana"),
  ).toBe("Ana aprovou a versão 2 em nome de Marcos Silva, pelo painel");
  expect(describeApprovalEvent("SENT_FOR_APPROVAL", { version: 1, noApprovers: true }, "Ana")).toBe(
    "Ana enviou a versão 1: aprovada na hora, sem aprovadores",
  );
  expect(describeApprovalEvent("STATUS_CHANGED", {}, "Ana")).toBeNull();
});
