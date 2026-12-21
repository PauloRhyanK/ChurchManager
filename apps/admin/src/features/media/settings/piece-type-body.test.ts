import { describe, expect, it } from "vitest";
import type { PieceType } from "./api";
import { emptyPieceTypeValues, generateQuestionKey, pieceTypeToBody, pieceTypeToValues } from "./piece-type-body";

const q = (label: string, key = "") => ({ key, label, type: "TEXT" as const, options: "", required: false });

describe("generateQuestionKey", () => {
  it("minúsculas, sem acento, _ no lugar do resto", () => {
    expect(generateQuestionKey("Qual é o Tema?", new Set())).toBe("qual_e_o_tema");
  });
  it("até 32 caracteres e sufixo _2, _3 se repetir", () => {
    const long = generateQuestionKey("a".repeat(50), new Set());
    expect(long).toHaveLength(32);
    const taken = new Set([long]);
    const second = generateQuestionKey("a".repeat(50), taken);
    expect(second).toHaveLength(32);
    expect(second.endsWith("_2")).toBe(true);
    taken.add(second);
    expect(generateQuestionKey("a".repeat(50), taken).endsWith("_3")).toBe(true);
    expect(generateQuestionKey("Tema", new Set(["tema"]))).toBe("tema_2");
  });
  it("começa sempre por letra", () => {
    expect(generateQuestionKey("2 vias", new Set())).toBe("q_2_vias");
  });
});

describe("pieceTypeToBody", () => {
  const existing = { ...emptyPieceTypeValues(), id: "t1", sortOrder: 0, description: null, name: "Arte para redes", minLeadDays: 7,
    extraQuestions: [{ key: "tema_antigo", label: "Tema", type: "TEXT", required: false }], defaultChecklist: [], approvalChain: [], showInBriefing: true, active: true } as PieceType;

  it("pergunta que já existia mantém a key, mesmo com o rótulo mudado; nova ganha a sua", () => {
    const values = { ...pieceTypeToValues(existing), name: " Arte para redes ", extraQuestions: [q("Tema novo", "tema_antigo"), q("Tema")] };
    const body = pieceTypeToBody(values, existing);
    expect(body.extraQuestions.map((x) => x.key)).toEqual(["tema_antigo", "tema"]);
  });

  it("monta campo a campo: opções só em SELECT, cadeia e descrição vazia", () => {
    const values = {
      ...emptyPieceTypeValues(),
      name: "Story",
      approvalChain: [{ step: "REQUESTER" }, { step: "USER:u1" }],
      extraQuestions: [{ key: "", label: "Cor", type: "SELECT" as const, options: "Azul\n\n Verde ", required: true }, q("Nota")],
      defaultChecklist: [{ text: " Revisar " }],
    };
    expect(pieceTypeToBody(values)).toEqual({
      name: "Story",
      description: null,
      minLeadDays: 7,
      extraQuestions: [
        { key: "cor", label: "Cor", type: "SELECT", options: ["Azul", "Verde"], required: true },
        { key: "nota", label: "Nota", type: "TEXT", required: false },
      ],
      defaultChecklist: ["Revisar"],
      approvalChain: [{ type: "REQUESTER" }, { type: "USER", userId: "u1" }],
      showInBriefing: true,
      active: true,
    });
  });
});
