import { SetMetadata } from '@nestjs/common';
import { PermissionLevel, PermissionModule } from '@prisma/client';

export const REQUIRE_MEDIA_ACCESS_KEY = 'requireMediaAccess';

export type MediaAccessRequirement = {
  module: PermissionModule;
  level: PermissionLevel;
};

/**
 * Exige que o usuário tenha QUALQUER UMA das permissões listadas para acessar
 * o handler/controller. Usar com `MediaAccessGuard` após `AuthGuard('jwt')`.
 */
export const RequireMediaAccess = (...reqs: MediaAccessRequirement[]) =>
  SetMetadata<string, MediaAccessRequirement[]>(REQUIRE_MEDIA_ACCESS_KEY, reqs);
