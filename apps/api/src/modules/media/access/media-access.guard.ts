import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/auth-user';
import { isSuperRole, levelSatisfies } from '../../access/permissions';
import {
  REQUIRE_MEDIA_ACCESS_KEY,
  type MediaAccessRequirement,
} from './require-media-access.decorator';

/**
 * Passa quem tem qualquer uma das permissões de `@RequireMediaAccess`.
 * Diferente do `PermissionsGuard`, rota sem o decorator responde 403.
 */
@Injectable()
export class MediaAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const reqs = this.reflector.getAllAndOverride<
      MediaAccessRequirement[] | undefined
    >(REQUIRE_MEDIA_ACCESS_KEY, [context.getHandler(), context.getClass()]);
    if (!reqs) {
      throw new ForbiddenException('Você não tem permissão para esta operação.');
    }
    const user = context
      .switchToHttp()
      .getRequest<{ user?: AuthUser }>().user;
    if (!user) {
      throw new ForbiddenException('Não autenticado.');
    }
    if (isSuperRole(user.role)) {
      return true;
    }
    const ok = reqs.some((r) =>
      levelSatisfies(user.permissions?.[r.module], r.level),
    );
    if (!ok) {
      throw new ForbiddenException('Você não tem permissão para esta operação.');
    }
    return true;
  }
}
