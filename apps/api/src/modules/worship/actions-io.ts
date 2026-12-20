// Ponte entre o módulo puro das ações (`actions.ts`) e o Nest/Prisma: erro de formato
// vira 400 e a lista vira o valor da coluna JSON.
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ActionsError, PonteAction, normalizeActions } from './actions';

/** Roda uma normalização do culto montado; erro de formato vira 400 com a mensagem em pt-BR. */
export function orBadRequest<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ActionsError) throw new BadRequestException(error.message);
    throw error;
  }
}

/** As ações recebidas, reconstruídas campo a campo (`null` = momento não montado). */
export const parseActions = (value: unknown): PonteAction[] | null =>
  value === null || value === undefined ? null : orBadRequest(() => normalizeActions(value));

/** As ações para gravar numa coluna: `null` (momento não montado) vira NULL no banco. */
export const actionsColumn = (actions: PonteAction[] | null) =>
  actions === null ? Prisma.DbNull : (actions as unknown as Prisma.InputJsonValue);
