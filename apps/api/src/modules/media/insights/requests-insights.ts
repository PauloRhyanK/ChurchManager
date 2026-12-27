import type { MediaRequestStatus } from '@prisma/client';
import { brMonth } from './br-time';
import { byName, type DaysSummary, daysBetween, groupBy, rate, summarizeDays } from './stats';

export type RequestRow = {
  id: string;
  origin: string;
  status: MediaRequestStatus;
  urgent: boolean;
  ministryId: string | null;
  ministryOther: string | null;
  createdAt: Date;
  triagedAt: Date | null;
  items: { pieceTypeId: string; pieceTypeName: string }[];
};

export type RequestsBlockBody = {
  received: { value: number; publicForm: number; panel: number };
  byStatus: { accepted: number; rejected: number; canceled: number; inbox: number };
  urgent: { count: number; rate: number | null };
  triageTime: DaysSummary;
  byMinistry: { ministryId: string | null; name: string; received: number; accepted: number; urgent: number; pieces: number }[];
  byPieceType: { pieceTypeId: string; name: string; pieces: number }[];
  monthly: { month: string; received: number }[];
};

export const triageTime = (rows: Pick<RequestRow, 'createdAt' | 'triagedAt'>[]) =>
  summarizeDays(rows.flatMap((r) => (r.triagedAt ? [daysBetween(r.createdAt, r.triagedAt)] : [])));

/** Bloco Pedidos: `rows` são os pedidos criados no período. */
export function requestsBlock(rows: RequestRow[], ministryNames: Map<string, string>, months: string[]): RequestsBlockBody {
  const count = (test: (r: RequestRow) => boolean) => rows.filter(test).length;
  const ministry = (ministryId: string | null, name: string, own: RequestRow[]) => ({
    ministryId,
    name,
    received: own.length,
    accepted: own.filter((r) => r.status === 'ACCEPTED').length,
    urgent: own.filter((r) => r.urgent).length,
    pieces: own.reduce((sum, r) => sum + r.items.length, 0),
  });
  const known = groupBy(rows.filter((r) => r.ministryId), (r) => r.ministryId!);
  const others = rows.filter((r) => !r.ministryId && r.ministryOther);
  const none = rows.filter((r) => !r.ministryId && !r.ministryOther);
  const pieces = groupBy(rows.flatMap((r) => r.items), (i) => i.pieceTypeId);
  const urgent = count((r) => r.urgent);
  return {
    received: { value: rows.length, publicForm: count((r) => r.origin === 'PUBLIC_FORM'), panel: count((r) => r.origin === 'PANEL') },
    byStatus: {
      accepted: count((r) => r.status === 'ACCEPTED'),
      rejected: count((r) => r.status === 'REJECTED'),
      canceled: count((r) => r.status === 'CANCELED'),
      inbox: count((r) => r.status === 'RECEIVED' || r.status === 'NEEDS_INFO'),
    },
    urgent: { count: urgent, rate: rate(urgent, rows.length) },
    triageTime: triageTime(rows),
    byMinistry: [
      ...[...known].map(([id, own]) => ministry(id, ministryNames.get(id) ?? 'Ministério removido', own)).sort(byName),
      ...(others.length ? [ministry(null, 'Outros', others)] : []),
      ...(none.length ? [ministry(null, 'Sem ministério', none)] : []),
    ],
    byPieceType: [...pieces]
      .map(([pieceTypeId, own]) => ({ pieceTypeId, name: own[own.length - 1].pieceTypeName, pieces: own.length }))
      .sort((a, b) => b.pieces - a.pieces || byName(a, b)),
    monthly: months.map((month) => ({ month, received: count((r) => brMonth(r.createdAt) === month) })),
  };
}
