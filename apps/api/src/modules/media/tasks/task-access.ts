import type { Prisma } from '@prisma/client';
import type { MediaAccess } from '../access/media-access';

export type TaskPermissions = { canAct: boolean; canEdit: boolean; canAdmin: boolean };

/** Equipe e coordenação veem todas as demandas; os demais, só as atribuídas a eles. */
const seesAll = (access: MediaAccess) => access.isTeam || access.isAdmin;

/** Pode ver e trabalhar na demanda: vê todas ou é o responsável. */
export function canTouchTask(access: MediaAccess, userId: string, task: { assigneeId: string | null }): boolean {
  return seesAll(access) || task.assigneeId === userId;
}

export function taskPermissions(
  access: MediaAccess,
  userId: string,
  task: { assigneeId: string | null },
): TaskPermissions {
  return { canAct: canTouchTask(access, userId, task), canEdit: seesAll(access), canAdmin: access.isAdmin };
}

/** Filtro de toda leitura de demanda, sempre somado ao `tenantId`. */
export function visibleTasksWhere(access: MediaAccess, userId: string): Prisma.MediaTaskWhereInput {
  return seesAll(access) ? {} : { assigneeId: userId };
}
