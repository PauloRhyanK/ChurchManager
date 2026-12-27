import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException, NotFoundException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../../auth/auth-user';
import { viewer as user } from '../testing';
import { AlbumRecognitionController } from './album-recognition.controller';
import { FaceEnrollmentsController } from './face-enrollments.controller';
import { FACES_ACCESS_KEY, FacesAccess, FacesAccessGuard, facesLevels, type FacesLevel } from './faces-access';
import { PersonMatchesController } from './person-matches.controller';

function guardFor(level: FacesLevel) {
  class Target {
    @FacesAccess(level)
    route() {}
  }
  const run = (u: AuthUser) =>
    new FacesAccessGuard(new Reflector()).canActivate({
      getHandler: () => Target.prototype.route,
      getClass: () => Target,
      switchToHttp: () => ({ getRequest: () => ({ user: u }) }),
    } as unknown as ExecutionContext);
  return run;
}

test('quem tem só MEDIA não vê nada: 404', () => {
  assert.deepEqual(facesLevels(user({ MEDIA: 'EDIT' })), { read: false, write: false, coordinator: false });
  assert.deepEqual(facesLevels(user({ MEDIA_PHOTOS: 'VIEW' })), { read: true, write: false, coordinator: false });
  assert.deepEqual(facesLevels(user({ MEDIA_PHOTOS: 'EDIT' })), { read: true, write: true, coordinator: false });
  assert.deepEqual(facesLevels(user({ MEDIA_ADMIN: 'VIEW' })), { read: true, write: false, coordinator: false });
  assert.deepEqual(facesLevels(user({ MEDIA_ADMIN: 'EDIT' })), { read: true, write: true, coordinator: true });
  for (const level of ['read', 'write', 'coordinator'] as const) {
    assert.throws(() => guardFor(level)(user({ MEDIA: 'EDIT' })), NotFoundException);
  }
  assert.throws(() => guardFor('coordinator')(user({ MEDIA_PHOTOS: 'EDIT' })), ForbiddenException);
  assert.equal(guardFor('write')(user({ MEDIA_PHOTOS: 'EDIT' })), true);
});

test('toda rota diz o nível; escrita nunca é leitura; revogar e apagar o índice são da coordenação', () => {
  const levels: Record<string, FacesLevel> = {};
  for (const ctrl of [FaceEnrollmentsController, AlbumRecognitionController, PersonMatchesController]) {
    const proto = ctrl.prototype as unknown as Record<string, object>;
    assert.ok((Reflect.getMetadata('__guards__', ctrl) as unknown[]).includes(FacesAccessGuard), ctrl.name);
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || Reflect.getMetadata('path', proto[name]) === undefined) continue;
      const level = Reflect.getMetadata(FACES_ACCESS_KEY, proto[name]) as FacesLevel;
      assert.ok(level, `${ctrl.name}.${name}`);
      // 0 = GET
      if (Reflect.getMetadata('method', proto[name]) !== 0) assert.notEqual(level, 'read', `${ctrl.name}.${name}`);
      levels[`${ctrl.name}.${name}`] = level;
    }
  }
  assert.equal(levels['FaceEnrollmentsController.revoke'], 'coordinator');
  assert.equal(levels['AlbumRecognitionController.purge'], 'coordinator');
});
