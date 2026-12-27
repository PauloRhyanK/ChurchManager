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

// ---------- o próprio banco falso (base das Tasks 4–8) ----------

test('banco falso: transação que falha desfaz linhas, writes, locks e auditoria; a linha antiga volta no mesmo objeto', async () => {
  const w = world();
  const story = w.db.rows.mediaPieceType[1];
  const before = { rows: w.db.rows.mediaPieceType.length, story: { ...story } };
  const fails = w.db.$transaction(async (tx) => {
    const db = tx as typeof w.db;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'media-teste-' + TENANT.id}))`;
    await db.mediaPieceType.create({ data: { tenantId: TENANT.id, name: 'Banner' } });
    await db.mediaPieceType.update({ where: { id: story.id }, data: { name: 'Story curto', active: false } });
    await w.auditService.record({ tenantId: TENANT.id, module: 'media', entityType: 'MediaPieceType', entityId: story.id, action: 'UPDATE' }, tx as never);
    await db.mediaPieceType.create({ data: { tenantId: TENANT.id, name: 'Arte para redes' } }); // P2002
  });
  await assert.rejects(fails, (e: unknown) => (e as { code?: string }).code === 'P2002');
  assert.equal(w.db.rows.mediaPieceType.length, before.rows);
  assert.equal(w.db.rows.mediaPieceType[1], story);
  assert.deepEqual(story, before.story);
  assert.deepEqual([w.db.writes, w.db.locks, w.audit], [[], [], []]);
});

test('banco falso: campo desconhecido, relação sem dados, operador de escrita e argumento desconhecido lançam erro', async () => {
  const w = world();
  const unknown = /fakeDb: /;
  const byKey = await w.db.mediaPieceType.findUnique({ where: { tenantId_name: { tenantId: TENANT.id, name: 'Story' } } });
  assert.equal(byKey?.minLeadDays, 5); // chave composta do schema funciona
  await assert.rejects(w.db.mediaPieceType.findUnique({ where: { tenantId_slug: { tenantId: TENANT.id, slug: 'x' } } }), unknown);
  await assert.rejects(w.db.adminUser.findFirst({ where: { permisionGroups: { some: {} } } }), unknown); // tabela vazia também
  await assert.rejects(w.db.mediaPieceType.findMany({ where: { requestItems: { every: {} } } }), unknown);
  await assert.rejects(w.db.mediaPieceType.findMany({ where: { tenant: { slug: TENANT.slug } } }), unknown); // 1:1 sem dados na linha
  assert.equal((await w.db.mediaPieceType.findMany({ where: { requestItems: { none: {} } } })).length, 6); // lista: lida da tabela
  await assert.rejects(w.db.mediaPieceType.findMany({ include: { tasks: true } } as never), unknown);
  const story = w.db.rows.mediaPieceType[1];
  await assert.rejects(w.db.mediaPieceType.update({ where: { id: story.id }, data: { sortOrder: { increment: 1 } } }), unknown);
  await assert.rejects(w.db.mediaPieceType.create({ data: { tenantId: TENANT.id, name: 'Banner', tasks: { create: [{}] } } }), unknown);
  assert.equal(story.sortOrder, 1);
  const json = await w.db.mediaPieceType.update({ where: { id: story.id }, data: { extraQuestions: [{ key: 'formato' }] } });
  assert.deepEqual(json.extraQuestions, [{ key: 'formato' }]); // coluna Json aceita objeto e lista
});
