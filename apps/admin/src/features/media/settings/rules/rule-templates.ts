import { EMPTY_FORM, type RuleFormValues } from "./rule-form";

const notify: RuleFormValues = { ...EMPTY_FORM, action: "NOTIFY" };

/** Modelos oferecidos com a lista vazia; abrem o formulário preenchido. */
export const RULE_TEMPLATES: RuleFormValues[] = [
  { ...notify, name: "Avisar a coordenação quando nascer uma demanda urgente", urgentOnly: true, notifyTo: ["COORDINATION"] },
  { ...notify, name: "Lembrar o responsável no dia de publicar", trigger: "PUBLISH_DATE", daysBefore: 0, notifyTo: ["ASSIGNEE"] },
  {
    ...notify,
    name: "Avisar o responsável e a coordenação quando uma demanda ficar 5 dias parada em produção",
    trigger: "TASK_STALE",
    staleStatus: "IN_PROGRESS",
    days: 5,
    notifyTo: ["ASSIGNEE", "COORDINATION"],
  },
  { ...notify, name: "Avisar quem pediu quando a peça for publicada", trigger: "TASK_MOVED", toStatus: "PUBLISHED", notifyTo: ["REQUESTER"] },
];
