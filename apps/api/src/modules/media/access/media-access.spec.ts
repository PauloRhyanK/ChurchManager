import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { AdminUserRole, AdminUserStatus, PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { MediaAccessGuard } from './media-access.guard';
import { mediaAccess } from './media-access';
import type { MediaAccessRequirement } from './require-media-access.decorator';

function makeContext(user?: AuthUser) {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as Parameters<MediaAccessGuard['canActivate']>[0];
}

function makeGuard(reqs?: MediaAccessRequirement[]) {
  return new MediaAccessGuard({ getAllAndOverride: () => reqs } as never);
}

function member(permissions: AuthUser['permissions']): AuthUser {
  return {
    userId: 'u1',
    tenantId: 't1',
    tenantSlug: 'demo',
    email: 'a@b.c',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}

const TEAM_OR_PHOTOS = [
  { module: PermissionModule.MEDIA, level: PermissionLevel.EDIT },
  { module: PermissionModule.MEDIA_PHOTOS, level: PermissionLevel.EDIT },
];
const admin = { ...member({}), role: AdminUserRole.TENANT_ADMIN };

test('basta uma das permissões listadas; administrador passa; sem usuário ou sem @RequireMediaAccess, 403', () => {
  const guard = makeGuard(TEAM_OR_PHOTOS);
  assert.equal(guard.canActivate(makeContext(member({ MEDIA_PHOTOS: 'EDIT' }))), true);
  assert.equal(guard.canActivate(makeContext(admin)), true);
  assert.throws(() => guard.canActivate(makeContext(member({ MEDIA: 'VIEW' }))), ForbiddenException);
  assert.throws(() => guard.canActivate(makeContext(member({ MEDIA_ADMIN: 'EDIT' }))), ForbiddenException);
  assert.throws(() => guard.canActivate(makeContext(undefined)), ForbiddenException);
  assert.throws(() => makeGuard(undefined).canActivate(makeContext(admin)), ForbiddenException);
});

test('mediaAccess lê os níveis do próprio AuthUser', () => {
  const none = { canView: false, isTeam: false, isAdmin: false, isPhotos: false };
  assert.deepEqual(mediaAccess(member({ MEDIA: 'EDIT' })), { ...none, canView: true, isTeam: true });
  assert.deepEqual(mediaAccess(member({ MEDIA_PHOTOS: 'VIEW' })), { ...none, canView: true });
  assert.deepEqual(mediaAccess(member({ EVENTS: 'EDIT' })), none);
  assert.deepEqual(mediaAccess(admin), { canView: true, isTeam: true, isAdmin: true, isPhotos: true });
});
