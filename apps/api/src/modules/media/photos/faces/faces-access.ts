import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionLevel } from '@prisma/client';
import { isSuperRole, levelSatisfies } from '../../../access/permissions';
import type { AuthUser } from '../../../auth/auth-user';
import { mediaAccess } from '../../access/media-access';

export type FacesLevel = 'read' | 'write' | 'coordinator';
export const FACES_ACCESS_KEY = 'media:faces-access';
/** Nível que a rota pede. Rota sem o decorator responde 404. */
export const FacesAccess = (level: FacesLevel) => SetMetadata(FACES_ACCESS_KEY, level);

/** Quem só tem `MEDIA` não tem nível nenhum: o reconhecimento é das fotos e da coordenação. */
export function facesLevels(user: AuthUser): Record<FacesLevel, boolean> {
  const { isPhotos, isAdmin } = mediaAccess(user);
  const views = (module: 'MEDIA_PHOTOS' | 'MEDIA_ADMIN') => levelSatisfies(user.permissions?.[module], PermissionLevel.VIEW);
  return {
    read: isSuperRole(user.role) || views('MEDIA_PHOTOS') || views('MEDIA_ADMIN'),
    write: isPhotos || isAdmin,
    coordinator: isAdmin,
  };
}

/** Sem acesso às fotos a rota não existe (404); com acesso e sem o nível, 403. */
@Injectable()
export class FacesAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const level = this.reflector.getAllAndOverride<FacesLevel | undefined>(FACES_ACCESS_KEY, [context.getHandler(), context.getClass()]);
    const { user } = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    const levels = user && facesLevels(user);
    if (!level || !levels?.read) throw new NotFoundException();
    if (!levels[level]) throw new ForbiddenException('Você não tem permissão para esta operação.');
    return true;
  }
}
