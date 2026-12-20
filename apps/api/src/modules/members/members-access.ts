import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../auth/auth-user';
import { isSuperRole, levelSatisfies } from '../access/permissions';

export function canEditMembers(user: AuthUser): boolean {
  return isSuperRole(user.role) || levelSatisfies(user.permissions?.[PermissionModule.MEMBERS], PermissionLevel.EDIT);
}

export function canEditUsers(user: AuthUser): boolean {
  return isSuperRole(user.role) || levelSatisfies(user.permissions?.[PermissionModule.USERS], PermissionLevel.EDIT);
}

/** Módulos que podem escolher uma pessoa no seletor (`lookup`). */
const LOOKUP_MODULES: PermissionModule[] = [
  PermissionModule.MEMBERS,
  PermissionModule.FINANCIAL,
  PermissionModule.SCHEDULES,
  PermissionModule.CELLS,
];

/** VIEW em qualquer um dos módulos acima. Resolvido aqui para não mexer no `PermissionsGuard`. */
@Injectable()
export class MemberLookupGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user) throw new ForbiddenException('Não autenticado.');
    if (isSuperRole(user.role)) return true;
    const ok = LOOKUP_MODULES.some((m) => levelSatisfies(user.permissions?.[m], PermissionLevel.VIEW));
    if (!ok) throw new ForbiddenException('Você não tem permissão para esta operação.');
    return true;
  }
}
