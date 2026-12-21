import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MediaSettingsController } from './media-settings.controller';
import { OTHER_TENANT, TENANT, check, member, world } from './testing';

const READS = ['getWorkflow', 'listPieceTypes'];
const WRITES = ['putWorkflow', 'createPieceType', 'updatePieceType', 'removePieceType', 'reorderPieceTypes'];

test('configurações: só MEDIA, mesmo EDIT, recebe 403 em tudo; MEDIA_ADMIN VIEW lê e não escreve; GET /team aceita MEDIA VIEW ou MEDIA_ADMIN VIEW', () => {
  for (const m of [...READS, ...WRITES])
    assert.throws(() => check(MediaSettingsController, m, member({ MEDIA: 'EDIT' })), ForbiddenException, m);
  const viewer = member({ MEDIA_ADMIN: 'VIEW' });
  for (const m of READS) assert.equal(check(MediaSettingsController, m, viewer), true, m);
  for (const m of WRITES) assert.throws(() => check(MediaSettingsController, m, viewer), ForbiddenException, m);
  assert.equal(check(MediaSettingsController, 'team', member({ MEDIA: 'VIEW' })), true);
  assert.equal(check(MediaSettingsController, 'team', viewer), true);
  assert.throws(() => check(MediaSettingsController, 'team', member({ CHURCH: 'EDIT' })), ForbiddenException);
});

test('primeira leitura cria os seis tipos padrão, com prazo e cadeia; outra igreja não os enxerga', async () => {
  const w = world({ empty: true });
  const types = await w.pieceTypes.list(TENANT.id);
  assert.deepEqual(types.map((t) => [t.name, t.minLeadDays]), [['Arte para redes', 7], ['Story', 5],
    ['Vídeo / reels', 14], ['Slide no telão', 3], ['Impresso', 15], ['Cobertura de foto e vídeo', 7]]);
  assert.deepEqual(types[0].approvalChain, [{ type: 'REQUESTER' }, { type: 'COORDINATION' }]);
  assert.deepEqual(types[3].approvalChain, [{ type: 'COORDINATION' }]);
  await assert.rejects(w.pieceTypes.getOrThrow(OTHER_TENANT.id, types[0].id), NotFoundException);
});
