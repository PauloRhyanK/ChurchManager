import { z } from "zod";
import type { BriefingBody, BriefingConfig, MediaChannel } from "../types";
import { daysBetween, urgencyOf } from "./urgency";

const MAX_QUANTITY = 20;
const MAX_LINKS = 5;
const MAX_DUE_DAYS = 365;
const MAX_ANSWER_TEXT = 500;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const digitsOf = (raw: string) => {
  const digits = raw.replace(/\D/g, "");
  return (digits.length === 12 || digits.length === 13) && digits.startsWith("55") ? digits.slice(2) : digits;
};

const isRealDay = (v: string) => ISO_DAY.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const isWebLink = (v: string) => {
  try {
    const url = new URL(v);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

const text = (label: string, max: number) =>
  z.string().trim().min(1, `Informe ${label}.`).max(max, `No máximo ${max} caracteres.`);
const optionalText = (max: number) => z.string().trim().max(max, `No máximo ${max} caracteres.`);
const optionalEmail = z
  .string()
  .trim()
  .max(255, "No máximo 255 caracteres.")
  .refine((v) => v === "" || z.string().email().safeParse(v).success, "Informe um e-mail válido.");
const optionalDay = z.string().refine((v) => v === "" || isRealDay(v), "Informe uma data válida.");

export interface BriefingValues {
  requester: { name: string; phone: string; email: string };
  ministryId: string;
  ministryOther: string;
  eventId: string;
  title: string;
  objective: string;
  audience: string;
  mandatoryText: string;
  referenceLinks: string[];
  channels: MediaChannel[];
  campaignStartDate: string;
  dueDate: string;
  urgentReason: string;
  approver: { name: string; phone: string; email: string };
  items: { pieceTypeId: string; quantity: number; answers: Record<string, string | number>; notes: string }[];
}

export function emptyBriefingValues(): BriefingValues {
  return {
    requester: { name: "", phone: "", email: "" },
    ministryId: "",
    ministryOther: "",
    eventId: "",
    title: "",
    objective: "",
    audience: "",
    mandatoryText: "",
    referenceLinks: [],
    channels: [],
    campaignStartDate: "",
    dueDate: "",
    urgentReason: "",
    approver: { name: "", phone: "", email: "" },
    items: [],
  };
}

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/** Regras do formulário de briefing (limites iguais aos do `SubmitBriefingDto`). `today` = dia de Brasília. */
export function buildBriefingSchema(config: BriefingConfig, today: string) {
  const maxItems = config.limits?.maxItems ?? 8;
  const optionalPhone = z
    .string()
    .refine((v) => v.trim() === "" || /^\d{10,11}$/.test(digitsOf(v)), "Informe o telefone com DDD.");

  return z
    .object({
      requester: z.object({
        name: text("o seu nome", 255),
        phone: z.string().refine((v) => /^\d{10,11}$/.test(digitsOf(v)), "Informe o telefone com DDD."),
        email: optionalEmail,
      }),
      ministryId: z.string(),
      ministryOther: optionalText(120),
      eventId: z.string(),
      title: text("o título", 160),
      objective: text("o objetivo", 2000),
      audience: optionalText(255),
      mandatoryText: optionalText(2000),
      referenceLinks: z
        .array(
          z
            .string()
            .trim()
            .max(500, "No máximo 500 caracteres.")
            .refine(isWebLink, "Use um link que comece com http:// ou https://."),
        )
        .max(MAX_LINKS, `No máximo ${MAX_LINKS} links.`),
      channels: z.array(z.string()).refine((c) => new Set(c).size === c.length, "Não repita o canal.") as z.ZodType<
        MediaChannel[]
      >,
      campaignStartDate: optionalDay,
      dueDate: z.string().refine(isRealDay, "Informe a data pedida."),
      urgentReason: optionalText(500),
      approver: z.object({ name: optionalText(255), phone: optionalPhone, email: optionalEmail }),
      items: z
        .array(
          z.object({
            pieceTypeId: z.string().min(1, "Escolha o tipo de peça."),
            quantity: z
              .number({ invalid_type_error: "Informe a quantidade." })
              .int("Use um número inteiro.")
              .min(1, "No mínimo 1.")
              .max(MAX_QUANTITY, `No máximo ${MAX_QUANTITY}.`),
            answers: z.record(z.union([z.string(), z.number()])),
            notes: optionalText(500),
          }),
        )
        .min(1, "Inclua ao menos uma peça.")
        .max(maxItems, `No máximo ${maxItems} peças.`),
    })
    .superRefine((v, ctx) => {
      if (!v.ministryId === !v.ministryOther.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["ministryId"],
          message: "Escolha o ministério ou informe qual é, um dos dois.",
        });
      }
      if (isRealDay(v.dueDate)) {
        const days = daysBetween(today, v.dueDate);
        if (days < 0 || days > MAX_DUE_DAYS) {
          ctx.addIssue({ code: "custom", path: ["dueDate"], message: "A data deve ficar entre hoje e 365 dias." });
        } else if (urgencyOf(v.items as { pieceTypeId: string }[], config.pieceTypes, v.dueDate, today).urgent && v.urgentReason.trim() === "") {
          ctx.addIssue({ code: "custom", path: ["urgentReason"], message: "Explique por que a data ficou curta." });
        }
      }
      v.items.forEach((item, n) => {
        const type = config.pieceTypes.find((t) => t.id === item.pieceTypeId);
        for (const q of type?.extraQuestions ?? []) {
          const value = item.answers[q.key];
          const path = ["items", n, "answers", q.key];
          if (isBlank(value)) {
            if (q.required) ctx.addIssue({ code: "custom", path, message: "Responda esta pergunta." });
            continue;
          }
          if (q.type === "NUMBER" && !(typeof value === "number" && Number.isFinite(value))) {
            ctx.addIssue({ code: "custom", path, message: "Informe um número." });
          } else if (q.type === "SELECT" && !(q.options ?? []).includes(String(value).trim())) {
            ctx.addIssue({ code: "custom", path, message: "Escolha uma das opções." });
          } else if (q.type === "TEXT" && String(value).trim().length > MAX_ANSWER_TEXT) {
            ctx.addIssue({ code: "custom", path, message: `No máximo ${MAX_ANSWER_TEXT} caracteres.` });
          }
        }
      });
    });
}

const orNull = (v: string) => (v.trim() === "" ? null : v.trim());

/** Corpo campo a campo (nunca reenvia o objeto do formulário). Vazio vira `null`; telefone só com dígitos. */
export function briefingToBody(
  values: BriefingValues,
  extra?: { formToken?: string; attachmentIds?: string[]; website?: string },
): BriefingBody {
  const a = values.approver;
  const hasApprover = [a.name, a.phone, a.email].some((v) => v.trim() !== "");
  const body: BriefingBody = {
    requester: {
      name: values.requester.name.trim(),
      phone: digitsOf(values.requester.phone),
      email: orNull(values.requester.email),
    },
    ministryId: orNull(values.ministryId),
    ministryOther: orNull(values.ministryOther),
    eventId: orNull(values.eventId),
    title: values.title.trim(),
    objective: values.objective.trim(),
    audience: orNull(values.audience),
    mandatoryText: orNull(values.mandatoryText),
    referenceLinks: values.referenceLinks.map((l) => l.trim()).filter(Boolean),
    channels: [...values.channels],
    campaignStartDate: orNull(values.campaignStartDate),
    dueDate: values.dueDate,
    urgentReason: orNull(values.urgentReason),
    approver: hasApprover
      ? {
          name: orNull(a.name),
          phone: a.phone.trim() === "" ? null : digitsOf(a.phone),
          email: orNull(a.email),
        }
      : null,
    items: values.items.map((item) => ({
      pieceTypeId: item.pieceTypeId,
      quantity: item.quantity,
      answers: Object.fromEntries(
        Object.entries(item.answers)
          .filter(([, v]) => !isBlank(v))
          .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]),
      ),
      notes: orNull(item.notes),
    })),
  };
  if (extra?.formToken !== undefined) body.formToken = extra.formToken;
  if (extra?.attachmentIds !== undefined) body.attachmentIds = extra.attachmentIds;
  if (extra?.website !== undefined) body.website = extra.website;
  return body;
}
