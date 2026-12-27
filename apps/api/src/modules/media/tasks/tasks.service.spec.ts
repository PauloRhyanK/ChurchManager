import 'reflect-metadata';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { messages, newRow, OTHER_TENANT, parse, PIECE_TYPE_IDS } from '../settings/testing';
import { CreateTaskDto, UpdateTaskDto } from './dto/task-write.dto';
import { ana, coord, day, SUSPENDED, taskWorld, type TaskWorld, TENANT_A, u1 } from './testing';

const T_U1 = 't-u1';
const T_U2 = 't-u2';
let w: TaskWorld;

beforeEach(() => {
  w = taskWorld();
  w.task(T_U1, { number: 111, assigneeId: 'u1', position: 3000 });
  w.task(T_U2, { number: 90, assigneeId: 'u2', position: 1000, dueDate: day('2026-12-23') });
});

test('só a equipe cria e edita; PATCH não aceita status', async () => {
  const svc = w.tasks;
  await assert.rejects(svc.create(u1, { title: 'Arte' }), ForbiddenException);
  await assert.rejects(svc.update(u1, T_U1, { title: 'x' }), ForbiddenException); // vê, mas não edita
  await assert.rejects(svc.update(u1, T_U2, { title: 'x' }), NotFoundException); // nem vê
  const errors = await validate(plainToInstance(UpdateTaskDto, { status: 'APPROVED' }), { whitelist: true, forbidNonWhitelisted: true });
  assert.equal(errors[0].property, 'status');
  assert.equal(w.rows.mediaTaskEvent.length, 0);
});

test('criar: próximo número, fim de A fazer, checklist do tipo, histórico e auditoria', async () => {
  Object.assign(w.rows.mediaPieceType.find((t) => t.id === PIECE_TYPE_IDS[1])!, { defaultChecklist: ['Revisar texto', 'Exportar'] });
  const d = await w.tasks.create(ana, { title: 'Story avulso', pieceTypeId: PIECE_TYPE_IDS[1], assigneeId: 'u1', dueDate: '2026-12-30', channels: ['INSTAGRAM'] });
  assert.deepEqual([d.number, d.status, d.position, d.dueDate, d.channels, d.briefing], [112, 'TODO', 4000, '2026-12-30', ['INSTAGRAM'], null]);
  assert.deepEqual([d.createdBy, d.assignee], [{ id: 'ana', name: 'Ana de Teste' }, { id: 'u1', name: 'Um de Teste' }]);
  assert.deepEqual(d.checklist.map((c) => [c.text, c.sortOrder]), [['Revisar texto', 0], ['Exportar', 1]]);
  assert.deepEqual(w.rows.mediaTaskEvent.map((e) => [e.kind, e.toStatus, e.actorName]), [['CREATED', 'TODO', 'Ana de Teste']]);
  assert.deepEqual(w.audit.map((a) => [a.module, a.entityType, a.action]), [['media', 'MediaTask', 'CREATE']]);
  assert.ok(w.db.locks.includes(`media-task-${TENANT_A}`));
});

test('editar: só o que veio muda; responsável e prazo entram no histórico; null limpa', async () => {
  await w.tasks.update(ana, T_U2, { assigneeId: 'u1', dueDate: '2026-12-28' });
  assert.deepEqual(
    w.rows.mediaTaskEvent.map((e) => [e.kind, e.meta]),
    [['ASSIGNED', { from: 'u2', to: 'u1' }], ['DUE_CHANGED', { from: '2026-12-23', to: '2026-12-28' }]],
  );
  assert.deepEqual([w.audit[0].action, w.audit[0].before, w.audit[0].after], [
    'UPDATE',
    { assigneeId: 'u2', dueDate: '2026-12-23' },
    { assigneeId: 'u1', dueDate: '2026-12-28' },
  ]);
  const d = await w.tasks.update(coord, T_U2, { assigneeId: null, dueDate: null });
  assert.deepEqual([d.assignee, d.dueDate, d.title], [null, null, 'Peça de teste']);
  const writes = w.db.writes.length;
  await w.tasks.update(ana, T_U2, { title: 'Peça de teste', assigneeId: null }); // nada mudou
  assert.deepEqual([w.db.writes.length, w.audit.length], [writes, 2]);
});

test('responsável fora da equipe é 400; ministério e evento de outra igreja, 404', async () => {
  w.rows.ministry.push(newRow('ministry', { id: 'm-b', tenantId: OTHER_TENANT.id, name: 'Jovens' }));
  w.rows.event.push(newRow('event', { id: 'e-b', tenantId: OTHER_TENANT.id, title: 'Retiro' }));
  for (const assigneeId of [SUSPENDED, 'bia']) {
    await assert.rejects(w.tasks.update(ana, T_U1, { assigneeId }), BadRequestException);
    await assert.rejects(w.tasks.create(ana, { title: 'x', assigneeId }), BadRequestException);
  }
  for (const over of [{ ministryId: 'm-b' }, { eventId: 'e-b' }]) {
    await assert.rejects(w.tasks.create(ana, { title: 'x', ...over }), NotFoundException);
    await assert.rejects(w.tasks.update(ana, T_U1, over), NotFoundException);
  }
  assert.equal(w.rows.mediaTask.length, 2);
});

test('corpos: título de 1 a 160, datas AAAA-MM-DD, canais sem repetir', async () => {
  assert.equal((await parse(CreateTaskDto, { title: '  Arte  ' })).title, 'Arte');
  for (const body of [{}, { title: ' ' }, { title: 'x'.repeat(161) }, { title: 'x', dueDate: '30/12/2026' }, { title: 'x', channels: ['SITE', 'SITE'] }, { title: 'x', tenantId: 'y' }]) {
    assert.ok(await messages(CreateTaskDto, body), JSON.stringify(body));
  }
  assert.ok(await messages(UpdateTaskDto, { title: null }));
  assert.equal(await messages(UpdateTaskDto, { assigneeId: null, dueDate: null, description: null, channels: [] }), null);
});
