import type { StatusMap } from "@/components/kit";
import type { DueState } from "./types";

export { MEDIA_CHANNEL_LABELS, MEDIA_TASK_STATUS } from "../requests/labels";

/** Selo do prazo no cartão; `NONE` não tem selo. */
export const DUE_STATE: StatusMap<Exclude<DueState, "NONE">> = {
  ON_TIME: { label: "No prazo", tone: "neutral" },
  DUE_SOON: { label: "Vence em breve", tone: "warning" },
  LATE: { label: "Atrasada", tone: "danger" },
};
