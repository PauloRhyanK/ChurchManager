import 'reflect-metadata';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { asset, messages, newRow } from '../settings/testing';
import { AddChecklistItemDto, AddCommentDto, AddTaskAssetsDto, UpdateChecklistItemDto } from './dto/task-write.dto';
import { TasksController } from './tasks.controller';
import { ana, bia, coord, taskWorld, type TaskWorld, TENANT_A, TENANT_B, u1, u2 } from './testing';

const [T_U1, T_U2, OK1, OK2, ARQ, FORA, DE_B] = ['t-u1', 't-u2', 'ok1', 'ok2', 'arq', 'fora', 'de-b'];
let w: TaskWorld;
const attached = (taskId: string) => w.rows.mediaTaskAsset.filter((a) => a.taskId === taskId).map((a) => a.assetId);

beforeEach(() => {
  w = taskWorld();
  w.task(T_U1, { assigneeId: 'u1' });
  w.task(T_U2, { assigneeId: 'u2' });
  const file = (id: string, over = {}) => ({ ...asset({ id, title: id, inLibrary: true, ...over }), collection: null, tags: [] });
  w.rows.mediaAsset.push(
    file(OK1),
    file(OK2),
    file(ARQ, { archivedAt: new Date() }),
    file(FORA, { inLibrary: false }),
    file(DE_B, { tenantId: TENANT_B }),
  );
});

test('VIEW não mexe na demanda de outra pessoa', async () => {
  await assert.rejects(w.checklist.add(u1, T_U2, { text: 'x' }), NotFoundException);
  await assert.rejects(w.activity.addComment(u1, T_U2, { body: 'x' }), NotFoundException);
  await assert.rejects(w.materials.add(u1, T_U2, { assetIds: [OK1] }), NotFoundException);
  await assert.rejects(w.activity.addComment(bia, T_U2, { body: 'x' }), NotFoundException);
  assert.deepEqual([w.comments.length, w.audit.length], [0, 0]);
});

test('checklist: marcar grava quem e quando, desmarcar zera; item de outra demanda é 404; o 31º é 409', async () => {
  const [item] = await w.checklist.add(u1, T_U1, { text: 'Feed' });
  await w.checklist.add(u1, T_U1, { text: 'Story' });
  const row = w.rows.mediaTaskChecklistItem[0];
  await w.checklist.update(u1, T_U1, item.id, { done: true });
  assert.equal(row.doneById, 'u1');
  assert.ok(row.doneAt);
  const list = await w.checklist.update(u1, T_U1, item.id, { done: false, sortOrder: 5 });
  assert.deepEqual([row.doneById, row.doneAt, list.map((i) => i.text)], [null, null, ['Story', 'Feed']]);
  await assert.rejects(w.checklist.update(ana, T_U2, item.id, { done: true }), NotFoundException);
  await assert.rejects(w.checklist.remove(ana, T_U2, item.id), NotFoundException);
  assert.deepEqual((await w.checklist.remove(u1, T_U1, item.id)).map((i) => i.text), ['Story']);
  assert.deepEqual(w.audit.map((a) => [a.action, (a.meta as { part: string; op: string }).op]), [
    ['UPDATE', 'add'], ['UPDATE', 'add'], ['UPDATE', 'update'], ['UPDATE', 'update'], ['UPDATE', 'remove'],
  ]);
  assert.equal(w.recorded.length, 0); // nada disto entra no histórico
  for (let i = 1; i < 30; i += 1) await w.checklist.add(ana, T_U1, { text: `${i}` });
  await assert.rejects(w.checklist.add(ana, T_U1, { text: 'mais um' }), ConflictException);
});

test('material arquivado, fora do acervo ou de outra igreja → 404 e nada é anexado', async () => {
  for (const bad of [ARQ, FORA, DE_B]) {
    await assert.rejects(w.materials.add(ana, T_U1, { assetIds: [OK1, bad] }), NotFoundException);
  }
  assert.equal(attached(T_U1).length, 0);
});

test('materiais: ignora os que já estão; passa de 50 é 409; desanexar o que não está é 404', async () => {
  await w.materials.add(u1, T_U1, { assetIds: [OK1] });
  const list = await w.materials.add(u1, T_U1, { assetIds: [OK1, OK2, OK2] });
  assert.deepEqual([list.map((a) => a.id).sort(), attached(T_U1), w.rows.mediaTaskAsset[0].addedById], [[OK1, OK2], [OK1, OK2], 'u1']);
  assert.deepEqual((await w.materials.remove(u1, T_U1, OK1)).map((a) => a.id), [OK2]);
  await assert.rejects(w.materials.remove(u1, T_U1, OK1), NotFoundException);
  for (let i = 0; i < 49; i += 1) {
    w.rows.mediaTaskAsset.push(newRow('mediaTaskAsset', { tenantId: TENANT_A, taskId: T_U1, assetId: `m${i}` }));
  }
  await assert.rejects(w.materials.add(u1, T_U1, { assetIds: [OK1] }), ConflictException);
});

test('conversa: apaga quem escreveu ou a coordenação; comentário de outra demanda é 404', async () => {
  const mine = await w.activity.addComment(u2, T_U2, { body: 'Pronto?' });
  assert.deepEqual([mine.type, mine.authorName, mine.body, mine.canDelete], ['COMMENT', 'Dois de Teste', 'Pronto?', true]);
  await assert.rejects(w.activity.removeComment(ana, T_U2, mine.id), ForbiddenException);
  await assert.rejects(w.activity.removeComment(coord, T_U1, mine.id), NotFoundException);
  await w.activity.removeComment(coord, T_U2, mine.id);
  const other = await w.activity.addComment(u2, T_U2, { body: 'Oi' });
  await w.activity.removeComment(u2, T_U2, other.id);
  assert.equal(w.comments.length, 0);
});

test('corpos no limite; o controller tem as 18 rotas', async () => {
  assert.equal(await messages(AddChecklistItemDto, { text: 'x'.repeat(255) }), null);
  assert.ok(await messages(AddChecklistItemDto, { text: 'x'.repeat(256) }));
  assert.ok(await messages(UpdateChecklistItemDto, { done: null }));
  assert.equal(await messages(AddCommentDto, { body: 'x'.repeat(4000) }), null);
  for (const body of ['', ' ', 'x'.repeat(4001)]) assert.ok(await messages(AddCommentDto, { body }));
  for (const assetIds of [[], ['x']]) assert.ok(await messages(AddTaskAssetsDto, { assetIds }));
  assert.equal(Object.getOwnPropertyNames(TasksController.prototype).length - 1, 18);
});
