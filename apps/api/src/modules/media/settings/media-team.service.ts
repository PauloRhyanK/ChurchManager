import { Injectable } from '@nestjs/common';
import { AdminUserRole, AdminUserStatus, PermissionModule, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

export type MediaTeamMember = { id: string; name: string; email: string };

const MEDIA_MODULES = [PermissionModule.MEDIA, PermissionModule.MEDIA_ADMIN, PermissionModule.MEDIA_PHOTOS];

/**
 * Equipe de mídia (D7): usuários ativos da igreja que são administradores ou estão num grupo
 * com `MEDIA`, `MEDIA_ADMIN` ou `MEDIA_PHOTOS`, em qualquer nível.
 */
function teamWhere(tenantId: string): Prisma.AdminUserWhereInput {
  return {
    tenantId,
    status: AdminUserStatus.ACTIVE,
    OR: [
      { role: { in: [AdminUserRole.TENANT_ADMIN, AdminUserRole.PLATFORM_ADMIN] } },
      { permissionGroups: { some: { group: { entries: { some: { module: { in: MEDIA_MODULES } } } } } } },
    ],
  };
}

@Injectable()
export class MediaTeamService {
  constructor(private readonly prisma: PrismaService) {}

  /** Por nome; quem está sem nome aparece pelo e-mail. */
  async list(tenantId: string): Promise<MediaTeamMember[]> {
    const users = await this.prisma.adminUser.findMany({
      where: teamWhere(tenantId),
      select: { id: true, name: true, email: true },
    });
    return users
      .map((u) => ({ id: u.id, name: u.name?.trim() || u.email, email: u.email }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) || a.email.localeCompare(b.email));
  }

  async has(tenantId: string, userId: string): Promise<boolean> {
    const user = await this.prisma.adminUser.findFirst({
      where: { id: userId, ...teamWhere(tenantId) },
      select: { id: true },
    });
    return user !== null;
  }
}
