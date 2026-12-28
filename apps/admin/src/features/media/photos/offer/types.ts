export type PackageStatus = "OFFERED" | "RELEASED" | "EXPIRED";
export type ReleaseReason = "PAID" | "FREE_ALBUM" | "COURTESY";
export type PaymentState = "PENDING" | "PAID" | "REFUNDED";

export interface AlbumOfferSummary {
  /** Pessoas com foto confirmada na oferta. */
  people: number;
  /** Delas, quantas recebem o aviso por e-mail. */
  toNotify: number;
  packages: number;
  viewed: number;
  released: Record<ReleaseReason, number>;
  removalRequests: number;
  duplicatePayments: number;
  /** Pago e sem foto para entregar. */
  undelivered: number;
  refunded: number;
  /** Só para a coordenação. */
  totalCents?: number;
}

export interface PackageRow {
  id: string;
  member: { id: string; name: string };
  photos: number;
  status: PackageStatus;
  releaseReason: ReleaseReason | null;
  /** Da liberação; oferecido, da criação. */
  date: string;
  noticeSentAt: string | null;
  firstViewedAt: string | null;
  payment: { state: PaymentState; duplicate: boolean; amountCents?: number } | null;
}

/** Chaves do React Query da oferta. */
export const offerKeys = {
  /** Tudo da oferta de um álbum. */
  album: (id: string) => ["media", "photos", "offer", id] as const,
  summary: (id: string) => ["media", "photos", "offer", id, "summary"] as const,
  packages: (id: string) => ["media", "photos", "offer", id, "packages"] as const,
  offered: (id: string) => ["media", "photos", "offer", id, "offered"] as const,
};
