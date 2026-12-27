import type { AlbumStatus } from "../types";

/** Situações em que dá para marcar e desmarcar pessoas; espelha `TAG_STATUSES` da API. */
export const canTagIn = (status: AlbumStatus): boolean => status === "CURATION" || status === "READY" || status === "PUBLISHED";
