import { z } from "zod";
import type { PieceType, PieceTypeApprover, PieceTypeBody, PieceTypeQuestion } from "./api";

export const MAX_QUESTIONS = 6;
export const MAX_CHAIN = 5;
export const MAX_CHECKLIST = 30;

const splitLines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export const pieceTypeSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(80, "No máximo 80 caracteres."),
  description: z.string().trim().max(255, "No máximo 255 caracteres."),
  minLeadDays: z
    .number({ invalid_type_error: "Informe o prazo em dias." })
    .int("Use um número inteiro.")
    .min(0, "No mínimo 0.")
    .max(365, "No máximo 365."),
  showInBriefing: z.boolean(),
  active: z.boolean(),
  approvalChain: z
    .array(z.object({ step: z.string().min(1, "Escolha a etapa.") }))
    .max(MAX_CHAIN, `No máximo ${MAX_CHAIN} etapas.`),
  extraQuestions: z
    .array(
      z
        .object({
          key: z.string(),
          label: z.string().trim().min(1, "Informe a pergunta.").max(120, "No máximo 120 caracteres."),
          type: z.enum(["TEXT", "NUMBER", "SELECT"]),
          options: z.string(),
          required: z.boolean(),
        })
        .refine((q) => q.type !== "SELECT" || splitLines(q.options).length > 0, {
          path: ["options"],
          message: "Informe ao menos uma opção.",
        }),
    )
    .max(MAX_QUESTIONS, `No máximo ${MAX_QUESTIONS} perguntas.`),
  defaultChecklist: z
    .array(z.object({ text: z.string().trim().min(1, "Informe o texto do item.").max(255, "No máximo 255 caracteres.") }))
    .max(MAX_CHECKLIST, `No máximo ${MAX_CHECKLIST} itens.`),
});

export type PieceTypeValues = z.infer<typeof pieceTypeSchema>;
type QuestionValue = PieceTypeValues["extraQuestions"][number];

const stepOf = (a: PieceTypeApprover) => (a.type === "USER" ? `USER:${a.userId ?? ""}` : a.type);

export function emptyPieceTypeValues(): PieceTypeValues {
  return {
    name: "",
    description: "",
    minLeadDays: 7,
    showInBriefing: true,
    active: true,
    approvalChain: [{ step: "COORDINATION" }],
    extraQuestions: [],
    defaultChecklist: [],
  };
}

export function pieceTypeToValues(t: PieceType): PieceTypeValues {
  return {
    name: t.name,
    description: t.description ?? "",
    minLeadDays: t.minLeadDays,
    showInBriefing: t.showInBriefing,
    active: t.active,
    approvalChain: t.approvalChain.map((a) => ({ step: stepOf(a) })),
    extraQuestions: t.extraQuestions.map((q) => ({
      key: q.key,
      label: q.label,
      type: q.type,
      options: (q.options ?? []).join("\n"),
      required: q.required,
    })),
    defaultChecklist: t.defaultChecklist.map((text) => ({ text })),
  };
}

const KEY_MAX = 32;

/**
 * Chave da pergunta a partir do rótulo: minúsculas, sem acento, `_` no lugar do que não for letra
 * ou número, até 32 caracteres, com `_2`, `_3`… se já existir em `taken`.
 */
export function generateQuestionKey(label: string, taken: ReadonlySet<string>): string {
  let base = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(base)) base = `q_${base}`.replace(/_+$/, "");
  base = base.slice(0, KEY_MAX).replace(/_+$/, "") || "pergunta";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, KEY_MAX - suffix.length).replace(/_+$/, "")}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Corpo de escrita, campo a campo. Pergunta que já existia mantém a `key`; as novas ganham uma. */
export function pieceTypeToBody(values: PieceTypeValues, existing?: PieceType): PieceTypeBody {
  const existingKeys = new Set((existing?.extraQuestions ?? []).map((q) => q.key));
  const kept = (q: QuestionValue) => q.key !== "" && existingKeys.has(q.key);
  const taken = new Set(values.extraQuestions.filter(kept).map((q) => q.key));
  const extraQuestions: PieceTypeQuestion[] = values.extraQuestions.map((q) => {
    const key = kept(q) ? q.key : generateQuestionKey(q.label, taken);
    taken.add(key);
    return {
      key,
      label: q.label.trim(),
      type: q.type,
      ...(q.type === "SELECT" ? { options: splitLines(q.options) } : {}),
      required: q.required,
    };
  });
  const approvalChain: PieceTypeApprover[] = values.approvalChain.map(({ step }) =>
    step.startsWith("USER:") ? { type: "USER", userId: step.slice(5) } : { type: step as "REQUESTER" | "COORDINATION" },
  );
  const description = values.description.trim();
  return {
    name: values.name.trim(),
    description: description === "" ? null : description,
    minLeadDays: values.minLeadDays,
    extraQuestions,
    defaultChecklist: values.defaultChecklist.map((i) => i.text.trim()),
    approvalChain,
    showInBriefing: values.showInBriefing,
    active: values.active,
  };
}
