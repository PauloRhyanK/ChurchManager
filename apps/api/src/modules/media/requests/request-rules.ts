import { BadRequestException, ConflictException } from '@nestjs/common';
import type { MediaRequestStatus } from '@prisma/client';

export const REQUEST_LIMITS = {
  maxItems: 8,
  maxQuantity: 20,
  maxReferenceLinks: 5,
  maxAttachments: 10,
  maxAttachmentBytes: 20_971_520,
  maxDueDays: 365,
  maxOpenPerPhone: 5,
  messageMaxLength: 2000,
  replyWindowDays: 30,
  formTokenMinutes: 120,
  orphanAttachmentHours: 24,
} as const;

const DAY_MS = 86_400_000;

/** Dia de hoje em Brasília, `YYYY-MM-DD`. */
export function todayInBrasilia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Dias inteiros de `fromYmd` até `toYmd` (negativo se `toYmd` for anterior). */
export function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round(
    (Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) /
      DAY_MS,
  );
}

export function lateByDays(
  dueDate: string,
  minLeadDays: number,
  today: string,
): number {
  return Math.max(0, minLeadDays - daysBetween(today, dueDate));
}

export function assertDueDateInRange(dueDate: string, today: string): void {
  const days = daysBetween(today, dueDate);
  if (!Number.isFinite(days) || days < 0 || days > REQUEST_LIMITS.maxDueDays) {
    throw new BadRequestException(['dueDate deve ficar entre hoje e 365 dias']);
  }
}

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return digits.slice(2);
  }
  return digits;
}

export type RequestAction =
  | 'REQUEST_INFO'
  | 'REQUESTER_REPLY'
  | 'ACCEPT'
  | 'REJECT'
  | 'CANCEL';

export function nextRequestStatus(
  from: MediaRequestStatus,
  action: RequestAction,
): MediaRequestStatus {
  const open = from === 'RECEIVED' || from === 'NEEDS_INFO';
  if (open) {
    if (action === 'ACCEPT') return 'ACCEPTED';
    if (action === 'REJECT') return 'REJECTED';
    if (action === 'CANCEL') return 'CANCELED';
    if (action === 'REQUEST_INFO' && from === 'RECEIVED') return 'NEEDS_INFO';
    if (action === 'REQUESTER_REPLY' && from === 'NEEDS_INFO') return 'RECEIVED';
  }
  throw new ConflictException(
    'Esta ação não vale para a situação atual do pedido.',
  );
}

export type RequestWindow = {
  status: MediaRequestStatus;
  triagedAt: Date | null;
  updatedAt: Date;
};

function isOpen(status: MediaRequestStatus): boolean {
  return status === 'RECEIVED' || status === 'NEEDS_INFO';
}

/** Aberto: sempre; fechado: até 30 dias depois do fechamento (triagem, ou última alteração). */
export function canReply(r: RequestWindow, now: Date): boolean {
  if (isOpen(r.status)) return true;
  const closedAt = (r.triagedAt ?? r.updatedAt).getTime();
  return now.getTime() - closedAt <= REQUEST_LIMITS.replyWindowDays * DAY_MS;
}

/** Só enquanto não foi aceito, recusado nem cancelado. */
export function canCancel(r: RequestWindow): boolean {
  return isOpen(r.status);
}
