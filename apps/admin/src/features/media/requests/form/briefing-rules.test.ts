import { afterEach, describe, expect, it } from "vitest";
import { httpError } from "../../settings/test-utils";
import type { BriefingConfig } from "../types";
import { briefingToBody, buildBriefingSchema, emptyBriefingValues, type BriefingValues } from "./briefing-schema";
import { clearDraft, loadDraft, saveDraft, tokenStillValid } from "./briefing-draft";
import { briefingFieldErrors } from "./field-errors";
import { todayInBrasilia, urgencyOf } from "./urgency";

const TYPES = [
  { id: "a", name: "Arte para redes", minLeadDays: 7 },
  { id: "s", name: "Story", minLeadDays: 5 },
];

const CONFIG: BriefingConfig = {
  formToken: "tok",
  church: { name: "Igreja Teste", logoUrl: null },
  intro: null,
  ministries: [{ id: "m1", name: "Louvor" }],
  events: [],
  pieceTypes: [
    {
      id: "a",
      name: "Arte para redes",
      description: null,
      minLeadDays: 7,
      extraQuestions: [{ key: "formato", label: "Formato", type: "SELECT", options: ["Feed", "Story"], required: true }],
    },
    { id: "s", name: "Story", description: null, minLeadDays: 5, extraQuestions: [] },
  ],
  channels: ["INSTAGRAM", "SCREEN"],
  limits: { maxItems: 8, maxAttachments: 10, maxAttachmentBytes: 20_971_520 },
};

const VALID: BriefingValues = {
  ...emptyBriefingValues(),
  requester: { name: "Fulano de Teste", phone: "27999990000", email: "fulano@exemplo.org" },
  ministryId: "m1",
  title: "Culto de Natal",
  objective: "Divulgar o culto",
  dueDate: "2026-12-30",
  items: [{ pieceTypeId: "a", quantity: 1, answers: { formato: "Feed" }, notes: "" }],
};

afterEach(() => sessionStorage.clear());

describe("regras do formulário de briefing", () => {
  it("o aviso de urgência aparece assim que a data fica curta para algum tipo; o dia é o de Brasília", () => {
    expect(urgencyOf([{ pieceTypeId: "a" }, { pieceTypeId: "s" }], TYPES, "2026-12-24", "2026-12-20")).toEqual({
      urgent: true,
      late: [
        { name: "Arte para redes", minLeadDays: 7, lateByDays: 3 },
        { name: "Story", minLeadDays: 5, lateByDays: 1 },
      ],
    });
    expect(urgencyOf([{ pieceTypeId: "s" }], TYPES, "2026-12-25", "2026-12-20").urgent).toBe(false);
    expect(todayInBrasilia(new Date("2026-12-21T01:00:00Z"))).toBe("2026-12-20");
  });

  it("a justificativa passa a ser obrigatória quando alguma peça fica fora do prazo", () => {
    const schema = buildBriefingSchema(CONFIG, "2026-12-20");
    expect(schema.safeParse({ ...VALID, dueDate: "2026-12-24", urgentReason: "" }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, dueDate: "2026-12-24", urgentReason: "Data confirmada ontem" }).success).toBe(true);
    expect(schema.safeParse({ ...VALID, dueDate: "2026-12-30", urgentReason: "" }).success).toBe(true);
    expect(schema.safeParse({ ...VALID, dueDate: "2026-12-19" }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, ministryId: "", ministryOther: "" }).success).toBe(false);
  });

  it("limites do pedido e pergunta obrigatória do tipo", () => {
    const schema = buildBriefingSchema(CONFIG, "2026-12-20");
    const item = VALID.items[0];
    expect(schema.safeParse({ ...VALID, dueDate: "2027-12-21" }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, dueDate: "2027-12-20" }).success).toBe(true);
    expect(schema.safeParse({ ...VALID, items: [] }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, items: Array(9).fill(item) }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, items: [{ ...item, quantity: 21 }] }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, items: [{ ...item, answers: {} }] }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, referenceLinks: Array(6).fill("https://exemplo.org") }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, referenceLinks: ["ftp://exemplo.org"] }).success).toBe(false);
    expect(schema.safeParse({ ...VALID, ministryId: "", ministryOther: "Jovens" }).success).toBe(true);
    expect(schema.safeParse({ ...VALID, requester: { ...VALID.requester, phone: "123" } }).success).toBe(false);
  });

  it("corpo: campo a campo, telefone só com dígitos, vazio vira null", () => {
    const body = briefingToBody(
      { ...VALID, requester: { name: "Fulano de Teste", phone: "(27) 99999-0000", email: "" } },
      { formToken: "tok", attachmentIds: ["a1"], website: "" },
    );
    expect(body.requester).toEqual({ name: "Fulano de Teste", phone: "27999990000", email: null });
    expect(Object.keys(body).sort()).toEqual([
      "approver", "attachmentIds", "audience", "campaignStartDate", "channels", "dueDate", "eventId", "formToken",
      "items", "mandatoryText", "ministryId", "ministryOther", "objective", "referenceLinks", "requester", "title",
      "urgentReason", "website",
    ]);
    expect(Object.keys(briefingToBody(VALID)).some((k) => ["formToken", "attachmentIds", "website"].includes(k))).toBe(false);
  });

  it("recarregar não perde o que foi digitado; token com mais de 110 minutos não vale; aba com lixo começa do zero", () => {
    const key = "media-briefing:igreja-teste";
    const draft = { values: VALID, step: 2, formToken: "tok", formTokenAt: 1_000, attachments: [{ assetId: "a1", name: "ref.pdf" }] };
    saveDraft(key, draft);
    expect(loadDraft(key)).toEqual(draft);
    expect([tokenStillValid(draft, 1_000 + 109 * 60_000), tokenStillValid(draft, 1_000 + 111 * 60_000)]).toEqual([true, false]);
    sessionStorage.setItem(key, "{quebrado");
    expect(loadDraft(key)).toBeNull();
    sessionStorage.setItem(key, JSON.stringify({ values: 1, step: "x" }));
    expect(loadDraft(key)).toBeNull();
    saveDraft(key, draft);
    clearDraft(key);
    expect(loadDraft(key)).toBeNull();
  });

  it("erro de campo aninhado cai no campo certo", () => {
    const err = httpError(400, { message: ["requester.phone deve ter DDD e número", "items.0.quantity deve ser de 1 a 20"] });
    expect(briefingFieldErrors(err)).toEqual({ "requester.phone": "deve ter DDD e número", "items.0.quantity": "deve ser de 1 a 20" });
    expect(briefingFieldErrors(httpError(429, { message: "x" }))).toEqual({});
  });
});
