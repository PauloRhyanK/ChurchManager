import assert from 'node:assert/strict';
import test from 'node:test';
import { ConflictException } from '@nestjs/common';
import type { MediaAlbumStatus } from '@prisma/client';
import {
  ALBUM_TRANSITIONS,
  albumCollectionName,
  albumDisplayState,
  albumPermissions,
  albumTitleFromService,
  assertAlbumTransition,
  closeDeletablePhotosWhere,
  photoViewWhere,
} from './album-rules';
import type { DisplayStateInput } from './album.types';

const NOW = new Date('2026-12-20T12:00:00Z');
const DAY = new Date('2026-12-14T00:00:00Z');
const ds = (status: MediaAlbumStatus, counts = {}, extra = {}) =>
  albumDisplayState(
    { status, counts: { photos: 0, uploading: 0, processing: 0, ...counts }, closesAt: null, pendingDeletion: 0, ...extra },
    NOW,
  );

test('displayState segue a tabela da seção 4.3', () => {
  assert.deepEqual(
    [ds('OPEN'), ds('OPEN', { uploading: 2 }), ds('OPEN', { photos: 5, processing: 1 }), ds('OPEN', { photos: 5 })],
    ['WAITING_UPLOAD', 'PROCESSING', 'PROCESSING', 'RECEIVING'],
  );
  assert.deepEqual(
    [ds('CURATION', { photos: 5 }), ds('PUBLISHED'), ds('CLOSED', {}, { pendingDeletion: 3 }), ds('CLOSED')],
    ['CURATION', 'PUBLISHED', 'CLOSING', 'CLOSED'],
  );
  assert.equal(ds('READY', {}, { closesAt: new Date('2027-01-01T00:00:00Z') }), 'READY');
  assert.equal(ds('READY', {}, { closesAt: new Date('2026-12-19T00:00:00Z') }), 'OVERDUE');
});

test('álbum pronto com o reconhecimento rodando aparece como RECOGNIZING', () => {
  const at = (recognitionStatus: DisplayStateInput['recognitionStatus'], status: DisplayStateInput['status'] = 'READY') =>
    albumDisplayState(
      { status, counts: { photos: 1, uploading: 0, processing: 0 }, closesAt: null, pendingDeletion: 0, recognitionStatus },
      NOW,
    );
  assert.deepEqual([at('INDEXING'), at('MATCHING'), at('DONE'), at('FAILED'), at('PURGED'), at(null)], ['RECOGNIZING', 'RECOGNIZING', 'READY', 'READY', 'READY', 'READY']);
  assert.equal(at('MATCHING', 'CLOSED'), 'CLOSED');
});

test('transições: só as da tabela; o resto é 409', () => {
  assert.deepEqual(ALBUM_TRANSITIONS, {
    CLOSE_UPLOADS: { from: ['OPEN'], to: 'CURATION' },
    REOPEN_UPLOADS: { from: ['CURATION'], to: 'OPEN' },
    FINISH_CURATION: { from: ['CURATION'], to: 'READY' },
    REOPEN_CURATION: { from: ['READY'], to: 'CURATION' },
    PUBLISH: { from: ['READY'], to: 'PUBLISHED' },
    CLOSE: { from: ['OPEN', 'CURATION', 'READY', 'PUBLISHED'], to: 'CLOSED' },
  });
  assert.equal(assertAlbumTransition('CLOSE', 'READY'), 'CLOSED');
  for (const [action, from] of [
    ['FINISH_CURATION', 'OPEN'],
    ['CLOSE', 'CLOSED'],
    ['REOPEN_CURATION', 'PUBLISHED'],
    ['PUBLISH', 'CURATION'],
    ['PUBLISH', 'PUBLISHED'],
  ] as const) {
    assert.throws(() => assertAlbumTransition(action, from), ConflictException);
  }
});

test('o que é foto na oferta e o que o encerramento apaga', () => {
  assert.deepEqual(photoViewWhere('a1', 'offered'), { albumId: 'a1', excluded: false, asset: { status: 'ACTIVE' } });
  assert.deepEqual(closeDeletablePhotosWhere('a1'), {
    albumId: 'a1',
    highlight: false,
    packageItems: { none: { package: { status: 'RELEASED' } } },
  });
});

test('título do culto, nome da coleção e permissões', () => {
  const title = (startTime: string) => albumTitleFromService({ name: 'Culto de domingo', date: DAY, startTime });
  assert.deepEqual(
    [title('19:00'), title('09:30')],
    ['Culto de domingo · 14/12 · 19h', 'Culto de domingo · 14/12 · 9h30'],
  );
  assert.equal(albumCollectionName({ title: title('19:00'), date: DAY }), '14/12 · Culto de domingo · 19h');
  assert.equal(albumCollectionName({ title: 'Batismo na praia', date: DAY }), '14/12 · Batismo na praia');
  assert.equal(albumCollectionName({ title: 'x'.repeat(160), date: DAY }).length, 120);

  const photos = { canView: true, isTeam: false, isAdmin: false, isPhotos: true };
  const admin = { ...photos, isAdmin: true, isPhotos: false };
  const can = (access: typeof photos, status: MediaAlbumStatus, extra = {}) =>
    Object.entries(albumPermissions(access, { status, ...extra }, NOW)).filter(([, v]) => v).map(([k]) => k);
  const ahead = { closesAt: new Date('2027-01-01T00:00:00Z') };
  assert.deepEqual(can(photos, 'OPEN'), ['canUpload', 'canCurate', 'canExclude', 'canDeletePhotos']);
  assert.deepEqual(can(admin, 'READY', ahead), ['canPublish', 'canClose']);
  assert.deepEqual(can(admin, 'READY', { ...ahead, recognitionStatus: 'MATCHING' }), ['canClose']);
  assert.deepEqual(can(admin, 'READY', { closesAt: NOW }), ['canClose']);
  assert.deepEqual(can(photos, 'READY', ahead), []);
  assert.deepEqual(can(admin, 'PUBLISHED', ahead), ['canExclude', 'canDeletePhotos', 'canSettleRemovals', 'canClose']);
  assert.deepEqual(can(photos, 'PUBLISHED', ahead), ['canExclude']);
  assert.deepEqual(can(admin, 'CLOSED'), ['canSettleRemovals']);
  assert.deepEqual(can(photos, 'CLOSED'), []);
  assert.deepEqual(can({ ...photos, isPhotos: false }, 'OPEN'), []);
});
