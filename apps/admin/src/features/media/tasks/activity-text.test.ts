import { expect, it } from "vitest";
import { activityText } from "./activity-text";
import type { TaskActivityItem } from "./types";

const event = (over: object) =>
  ({ type: "EVENT", kind: "STATUS_CHANGED", fromStatus: "IN_PROGRESS", toStatus: "IN_APPROVAL", ...over }) as TaskActivityItem;

it("movimento à força aparece como manual, com o motivo; tipo desconhecido aparece cru", () => {
  expect(activityText(event({ meta: { manual: true, reason: "aprovado em reunião" } }))).toBe(
    "Moveu de Em produção para Em aprovação (manual: aprovado em reunião)",
  );
  expect(activityText(event({ kind: "TIPO_NOVO" }))).toBe("TIPO_NOVO");
});

it("uma frase para cada tipo desta etapa", () => {
  const texts = [
    event({ kind: "CREATED" }),
    event({ meta: null }),
    event({ kind: "ASSIGNED", meta: { from: null, to: "u1" } }),
    event({ kind: "ASSIGNED", meta: { from: "u1", to: null } }),
    event({ kind: "DUE_CHANGED", meta: { from: "2026-12-20", to: "2026-12-23" } }),
    event({ kind: "DUE_CHANGED", meta: { from: "2026-12-20", to: null } }),
    event({ kind: "PUBLISHED" }),
    event({ kind: "CANCELED", meta: { reason: "evento adiado" } }),
    event({ kind: "REOPENED" }),
    event({ kind: "DUE_REMINDER", meta: { dueDate: "2026-12-23" } }),
    event({ kind: "OVERDUE_NOTICE", meta: { dueDate: "2026-12-23" } }),
    event({ kind: "RULE_NOTIFIED", meta: { recipients: 2 } }),
    event({ kind: "RULE_CHECKLIST_ADDED", meta: { items: ["Legenda"] } }),
  ].map((e) => activityText(e));
  expect(texts).toEqual([
    "Criou a demanda",
    "Moveu de Em produção para Em aprovação",
    "Trocou o responsável",
    "Tirou o responsável",
    "Mudou o prazo para 23/12/2026",
    "Tirou o prazo",
    "Publicou",
    "Cancelou: evento adiado",
    "Reabriu a demanda",
    "Lembrete enviado: prazo em 23/12/2026",
    "Aviso de atraso enviado: prazo era 23/12/2026",
    "Aviso enviado",
    "Itens acrescentados ao checklist: Legenda",
  ]);
});

it("com a lista da equipe, diz para quem a demanda foi", () => {
  const names = new Map([["u1", "Ana de Teste"]]);
  expect(activityText(event({ kind: "ASSIGNED", meta: { from: null, to: "u1" } }), names)).toBe("Passou para Ana de Teste");
});
