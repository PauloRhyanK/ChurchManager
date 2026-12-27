import { expect, it } from "vitest";
import { EMPTY_FORM, actionsFor, fromRule, ruleSchema, toRuleBody, toRuleUpdate, type RuleFormValues } from "./rule-form";
import { ruleSentence } from "./rule-sentence";
import { RULE_TEMPLATES } from "./rule-templates";
import type { Rule } from "./types";

const PT = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
const U = "7c6b5a4f-3e2d-4c1b-8a0f-9e8d7c6b5a4f";
const LEO_RULE: Rule = {
  id: "r1",
  name: "Vídeo vai para o Léo",
  trigger: "TASK_CREATED",
  toStatus: null,
  staleStatus: null,
  days: null,
  daysBefore: null,
  pieceTypes: [{ id: PT, name: "Vídeo / reels", active: true }],
  channels: [],
  ministries: [],
  urgentOnly: false,
  action: "ASSIGN",
  assignUser: { id: U, name: "Léo", inTeam: true },
  overwrite: false,
  checklistItems: [],
  notifyTo: [],
  notifyEmails: [],
  message: null,
  active: true,
  disabledReason: null,
  sortOrder: 1000,
  lastRunAt: null,
  runsLast30Days: 0,
  createdAt: "2026-12-20T15:10:00.000Z",
};
const sentence = (rule: Rule) => ruleSentence(rule).map((p) => (p.strong ? `**${p.text}**` : p.text)).join("");

it("o formulário só oferece as ações que valem para o gatilho, e o corpo leva só os campos do gatilho e da ação", () => {
  expect([actionsFor("TASK_CREATED"), actionsFor("TASK_STALE"), actionsFor("PUBLISH_DATE")]).toEqual([["ASSIGN", "ADD_CHECKLIST", "NOTIFY"], ["NOTIFY"], ["NOTIFY"]]);
  const values: RuleFormValues = { ...EMPTY_FORM, name: "Vídeo vai para o Léo", trigger: "TASK_CREATED", pieceTypeIds: [PT], action: "ASSIGN", assignUserId: U, overwrite: false, days: 5, notifyTo: ["TEAM"] };
  expect(toRuleBody(values)).toEqual({ name: "Vídeo vai para o Léo", trigger: "TASK_CREATED", pieceTypeIds: [PT], action: "ASSIGN", assignUserId: U, overwrite: false });
  expect(sentence(LEO_RULE)).toBe("Quando uma demanda de **Vídeo / reels** é criada, atribuir a **Léo**.");
});

it("os quatro modelos prontos são corpos válidos", () => {
  expect(RULE_TEMPLATES.map((t) => toRuleBody({ ...t, name: "M" }))).toEqual([
    { name: "M", trigger: "TASK_CREATED", urgentOnly: true, action: "NOTIFY", notifyTo: ["COORDINATION"] },
    { name: "M", trigger: "PUBLISH_DATE", daysBefore: 0, action: "NOTIFY", notifyTo: ["ASSIGNEE"] },
    { name: "M", trigger: "TASK_STALE", staleStatus: "IN_PROGRESS", days: 5, action: "NOTIFY", notifyTo: ["ASSIGNEE", "COORDINATION"] },
    { name: "M", trigger: "TASK_MOVED", toStatus: "PUBLISHED", action: "NOTIFY", notifyTo: ["REQUESTER"] },
  ]);
  for (const t of RULE_TEMPLATES) expect(ruleSchema.safeParse(t).success).toBe(true);
});

it("na edição, o filtro esvaziado vai como null: ausente não mudaria nada", () => {
  const values = { ...fromRule(LEO_RULE), pieceTypeIds: [] };
  expect(toRuleUpdate(values)).toEqual({
    name: "Vídeo vai para o Léo",
    trigger: "TASK_CREATED",
    pieceTypeIds: null,
    channels: null,
    ministryIds: null,
    urgentOnly: null,
    action: "ASSIGN",
    assignUserId: U,
    overwrite: false,
  });
  const notify: RuleFormValues = { ...EMPTY_FORM, name: "N", action: "NOTIFY", notifyEmails: "a@exemplo.org\n\n a@exemplo.org " };
  expect(toRuleUpdate(notify)).toMatchObject({ notifyTo: null, notifyEmails: ["a@exemplo.org"], message: null });
});

it("quem pediu só entra quando a demanda chega a Aprovado ou Publicado", () => {
  const values: RuleFormValues = { ...EMPTY_FORM, name: "N", trigger: "TASK_MOVED", toStatus: "IN_PROGRESS", action: "NOTIFY", notifyTo: ["REQUESTER", "TEAM"] };
  expect(toRuleBody(values).notifyTo).toEqual(["TEAM"]);
  expect(ruleSchema.safeParse({ ...values, notifyTo: ["REQUESTER"] }).success).toBe(false);
});

it("frases dos outros gatilhos e ações", () => {
  expect(
    sentence({ ...LEO_RULE, trigger: "TASK_STALE", staleStatus: "IN_PROGRESS", days: 5, pieceTypes: [], urgentOnly: true, action: "NOTIFY", assignUser: null, notifyTo: ["ASSIGNEE", "COORDINATION"] }),
  ).toBe("Quando uma demanda **urgente** fica **5 dias** parada em **Em produção**, avisar **o responsável** e **a coordenação**.");
  expect(sentence({ ...LEO_RULE, trigger: "PUBLISH_DATE", daysBefore: 0, pieceTypes: [], action: "NOTIFY", assignUser: null, notifyTo: ["ASSIGNEE"] })).toBe(
    "No dia de publicar uma demanda, avisar **o responsável**.",
  );
  expect(sentence({ ...LEO_RULE, trigger: "TASK_MOVED", toStatus: "APPROVED", channels: ["INSTAGRAM", "SITE"], action: "ADD_CHECKLIST", assignUser: null, checklistItems: ["Legenda"] })).toBe(
    "Quando uma demanda de **Vídeo / reels** para **Instagram** ou **Site** chega a **Aprovado**, acrescentar ao checklist **Legenda**.",
  );
});
