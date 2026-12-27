import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { NotFoundException } from '@nestjs/common';
import type { PermissionMap } from '../../access/permissions';
import { REQUIRE_MEDIA_ACCESS_KEY, type MediaAccessRequirement } from '../access/require-media-access.decorator';
import { AlbumsController } from './albums.controller';
import { PhotoSettingsController } from './photo-settings.controller';
import { assetRow, build, viewer } from './testing';

type Ctrl = { prototype: object };

/** O que o `@RequireMediaAccess` pede: o do método ou, se faltar, o da classe. */
function requirementsOf(ctrl: Ctrl, name: string): MediaAccessRequirement[] {
  const handler = (ctrl.prototype as Record<string, object>)[name];
  assert.equal(typeof handler, 'function', name);
  return Reflect.getMetadata(REQUIRE_MEDIA_ACCESS_KEY, handler) ?? Reflect.getMetadata(REQUIRE_MEDIA_ACCESS_KEY, ctrl) ?? [];
}
const handlers = (ctrl: Ctrl) =>
  Object.getOwnPropertyNames(ctrl.prototype).filter(
    (n) => n !== 'constructor' && Reflect.getMetadata('path', (ctrl.prototype as Record<string, object>)[n]) !== undefined,
  );
/** `RequestMethod.GET`. */
const isGet = (ctrl: Ctrl, name: string) => Reflect.getMetadata('method', (ctrl.prototype as Record<string, object>)[name]) === 0;

test('toda rota de álbum exige MEDIA_PHOTOS ou MEDIA_ADMIN; MEDIA sozinho nunca', () => {
  for (const ctrl of [AlbumsController, PhotoSettingsController]) {
    assert.ok(handlers(ctrl).length > 0);
    for (const name of handlers(ctrl)) {
      const reqs = requirementsOf(ctrl, name);
      assert.ok(reqs.length > 0, name);
      assert.ok(reqs.every((r) => r.module === 'MEDIA_PHOTOS' || r.module === 'MEDIA_ADMIN'), name);
      if (!isGet(ctrl, name)) assert.ok(reqs.every((r) => r.level === 'EDIT'), `${name} escreve e pede EDIT`);
    }
  }
});

test('encerrar, configurações e refazer marca d\'água: só a coordenação', () => {
  for (const [ctrl, name] of [
    [AlbumsController, 'close'],
    [AlbumsController, 'rewatermark'],
    [PhotoSettingsController, 'get'],
    [PhotoSettingsController, 'put'],
    [PhotoSettingsController, 'preview'],
  ] as const) {
    assert.deepEqual(requirementsOf(ctrl, name), [{ module: 'MEDIA_ADMIN', level: 'EDIT' }], name);
  }
});

test('foto de álbum fora do acervo: 404 para quem só tem MEDIA', async () => {
  const { assets, db } = build();
  db.rows.mediaAsset.push(assetRow({ id: 'a1', source: 'ALBUM', inLibrary: false }));
  const read = (permissions: PermissionMap) => assets.getForViewer(viewer(permissions), 'a1');
  await assert.rejects(() => read({ MEDIA: 'EDIT' }), NotFoundException);
  await assert.doesNotReject(() => read({ MEDIA_PHOTOS: 'VIEW' }));
  db.rows.mediaAsset[0].inLibrary = true;
  await assert.doesNotReject(() => read({ MEDIA: 'VIEW' }));
});
