import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { isSuperRole, levelSatisfies } from '../../access/permissions';

/** Bandeiras de acesso ao módulo Mídia derivadas das permissões do usuário. */
export function mediaAccess(user: AuthUser): {
  canView: boolean;
  isTeam: boolean;
  isAdmin: boolean;
  isPhotos: boolean;
} {
  if (isSuperRole(user.role)) {
    return { canView: true, isTeam: true, isAdmin: true, isPhotos: true };
  }
  const p = user.permissions;
  const edit = (m: PermissionModule) =>
    levelSatisfies(p?.[m], PermissionLevel.EDIT);
  const view = (m: PermissionModule) =>
    levelSatisfies(p?.[m], PermissionLevel.VIEW);
  return {
    canView:
      view(PermissionModule.MEDIA) ||
      view(PermissionModule.MEDIA_ADMIN) ||
      view(PermissionModule.MEDIA_PHOTOS),
    isTeam: edit(PermissionModule.MEDIA),
    isAdmin: edit(PermissionModule.MEDIA_ADMIN),
    isPhotos: edit(PermissionModule.MEDIA_PHOTOS),
  };
}

export type MediaAccess = ReturnType<typeof mediaAccess>;
