import { PermissionLevel, PermissionModule } from '@prisma/client';
import { isSuperRole, levelSatisfies } from '../../access/permissions';
import type { AuthUser } from '../../auth/auth-user';

export type OverviewAccess = { production: boolean; team: boolean; coordination: boolean; photos: boolean };

/** Que blocos da visão geral a pessoa recebe. A coordenação (`MEDIA_ADMIN` `VIEW`) recebe todos. */
export function overviewAccess(user: AuthUser): OverviewAccess {
  const has = (module: PermissionModule, level: PermissionLevel) => levelSatisfies(user.permissions?.[module], level);
  const coordination = isSuperRole(user.role) || has(PermissionModule.MEDIA_ADMIN, PermissionLevel.VIEW);
  return {
    production: coordination || has(PermissionModule.MEDIA, PermissionLevel.VIEW),
    team: coordination || has(PermissionModule.MEDIA, PermissionLevel.EDIT),
    coordination,
    photos: coordination || has(PermissionModule.MEDIA_PHOTOS, PermissionLevel.VIEW),
  };
}
