import { BadRequestException, ConflictException } from '@nestjs/common';
import type { MediaTaskStatus } from '@prisma/client';
import type { TaskPermissions } from './task-access';

/** Colunas do quadro, na ordem. Cancelada não tem coluna. */
export const BOARD_COLUMNS = [
  'TODO',
  'IN_PROGRESS',
  'IN_APPROVAL',
  'CHANGES_REQUESTED',
  'APPROVED',
  'PUBLISHED',
] as const satisfies readonly MediaTaskStatus[];

export type BoardColumn = (typeof BOARD_COLUMNS)[number];

export const TASK_STATUS_LABELS: Record<MediaTaskStatus, string> = {
  TODO: 'A fazer',
  IN_PROGRESS: 'Em produção',
  IN_APPROVAL: 'Em aprovação',
  CHANGES_REQUESTED: 'Ajustes',
  APPROVED: 'Aprovado',
  PUBLISHED: 'Publicado',
  CANCELED: 'Cancelada',
};

/** Destinos que a coordenação alcança de qualquer coluna, com motivo. */
const FORCEABLE: readonly MediaTaskStatus[] = ['IN_APPROVAL', 'CHANGES_REQUESTED', 'APPROVED'];

export type MoveKind = 'REORDER' | 'NORMAL' | 'UNPUBLISH' | 'FORCED';

/**
 * Tabela de movimentos das pessoas (seção 3.2); a primeira linha que casar decide. Linha que só
 * existe para outro papel conta como movimento fora da tabela: 409, nunca 403 (D1).
 */
export function resolveMove(input: {
  from: MediaTaskStatus;
  to: MediaTaskStatus;
  perms: TaskPermissions;
  hasApprovers: boolean;
  reason?: string | null;
}): MoveKind {
  const { from, to, perms, hasApprovers, reason } = input;
  if (from === to) return 'REORDER';
  if (from === 'CANCELED') throw new ConflictException('Esta demanda está cancelada. Reabra antes de mover.');
  const production = (from === 'TODO' && to === 'IN_PROGRESS') || (from === 'IN_PROGRESS' && to === 'TODO');
  if (production && perms.canAct) return 'NORMAL';
  if (from === 'IN_PROGRESS' && to === 'APPROVED' && perms.canEdit && !hasApprovers) return 'NORMAL';
  if (from === 'APPROVED' && to === 'PUBLISHED' && perms.canEdit) return 'NORMAL';
  if (from === 'PUBLISHED' && to === 'APPROVED' && perms.canAdmin) return 'UNPUBLISH';
  if (FORCEABLE.includes(to) && perms.canAdmin) {
    if (!reason?.trim()) throw new BadRequestException('Este movimento é à força: informe o motivo.');
    return 'FORCED';
  }
  throw new ConflictException(`Esta demanda não pode ir de «${TASK_STATUS_LABELS[from]}» para «${TASK_STATUS_LABELS[to]}».`);
}
