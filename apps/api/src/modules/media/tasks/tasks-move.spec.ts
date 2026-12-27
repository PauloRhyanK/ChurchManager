import 'reflect-metadata';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { messages, PIECE_TYPE_IDS, REQUEST_ID, seedRequest, TENANT, TOKEN, ITEM_A } from '../settings/testing';
import { CancelTaskDto, MoveTaskDto, PublishTaskDto } from './dto/task-write.dto';
import type { TasksService } from './tasks.service';
import { ana, bia, coord, taskWorld, type TaskWorld, u1 } from './testing';

const [P1, P2, P3, T1, IA, AP, CA] = ['p1', 'p2', 'p3', 't1', 'ia', 'ap', 'ca'];
let w: TaskWorld;
let svc: TasksService;
const stored = (id: string) => w.stored(id);
const last = () => w.recorded.at(-1)!;

/** Tudo de um tipo com aprovadores. */
beforeEach(() => {
  w = taskWorld();
  svc = w.tasks;
  Object.assign(w.rows.mediaPieceType.find((t) => t.id === PIECE_TYPE_IDS[0])!, { approvalChain: [{ type: 'COORDINATION' }] });
  const add = (id: string, status: string, position: number, over = {}) => w.task(id, { status, position, pieceTypeId: PIECE_TYPE_IDS[0], ...over });
  add(P1, 'IN_PROGRESS', 1000);
  add(P2, 'IN_PROGRESS', 1001);
  add(P3, 'IN_PROGRESS', 2000);
  add(T1, 'TODO', 1000, { assigneeId: 'u1' });
  add(IA, 'IN_APPROVAL', 1000);
  add(AP, 'APPROVED', 1000, { approvedAt: new Date() });
  add(CA, 'CANCELED', 1000, { cancelReason: 'evento adiado', canceledAt: new Date() });
});

test('equipe não leva para Em aprovação; a coordenação leva com motivo e o histórico marca manual', async () => {
  await assert.rejects(svc.move(ana, P3, { toStatus: 'IN_APPROVAL', afterTaskId: null }), ConflictException);
  await svc.move(coord, P3, { toStatus: 'IN_APPROVAL', afterTaskId: null, reason: 'aprovado em reunião' });
  const h = last();
  assert.deepEqual(
    [stored(P3).status, h.kind, h.fromStatus, h.toStatus, h.meta],
    ['IN_APPROVAL', 'STATUS_CHANGED', 'IN_PROGRESS', 'IN_APPROVAL', { manual: true, reason: 'aprovado em reunião' }],
  );
  assert.deepEqual(w.audit.map((a) => [a.action, a.meta]), [['MOVE', { manual: true, reason: 'aprovado em reunião' }]]);
});

test('âncora que já saiu da coluna: o cartão vai para o fim; sem espaço entre os vizinhos, renumera a coluna', async () => {
  const card = await svc.move(ana, T1, { toStatus: 'IN_PROGRESS', afterTaskId: AP }); // AP não está em Em produção
  assert.deepEqual([card.status, card.position], ['IN_PROGRESS', 3000]);
  assert.ok(stored(T1).startedAt);
  assert.equal(stored(T1).position, 3000);
  await svc.move(ana, P3, { toStatus: 'IN_PROGRESS', afterTaskId: P1 }); // entre 1000 e 1001
  assert.deepEqual([P1, P3, P2, T1].map((id) => stored(id).position), [1000, 2000, 3000, 4000]);
  assert.deepEqual([w.recorded.length, w.audit.length], [1, 1]); // reordenar não grava histórico nem auditoria
});

test('voluntário move a própria demanda e não alcança a dos outros; outra igreja é 404', async () => {
  await svc.move(u1, T1, { toStatus: 'IN_PROGRESS', afterTaskId: null });
  assert.deepEqual([stored(T1).status, stored(T1).position], ['IN_PROGRESS', 0]);
  await assert.rejects(svc.move(u1, P1, { toStatus: 'TODO', afterTaskId: null }), NotFoundException);
  await assert.rejects(svc.move(bia, P1, { toStatus: 'TODO', afterTaskId: null }), NotFoundException);
});

test('sem aprovadores, a equipe aprova direto', async () => {
  Object.assign(stored(P1), { pieceTypeId: null });
  await svc.move(ana, P1, { toStatus: 'APPROVED', afterTaskId: null });
  assert.ok(stored(P1).approvedAt);
  assert.equal(last().meta, null);
});

test('publicar só de Aprovado, com data e link', async () => {
  await assert.rejects(svc.publish(ana, P1, {}), ConflictException);
  await assert.rejects(svc.publish(u1, T1, {}), ForbiddenException);
  await svc.publish(ana, AP, { publishedUrl: 'https://example.com/post' });
  assert.ok(stored(AP).publishedAt);
  assert.deepEqual(
    [stored(AP).status, stored(AP).publishedUrl, last().kind],
    ['PUBLISHED', 'https://example.com/post', 'PUBLISHED'],
  );
  await assert.rejects(svc.move(ana, AP, { toStatus: 'APPROVED', afterTaskId: null }), ConflictException);
  const approvedAt = stored(AP).approvedAt;
  await svc.move(coord, AP, { toStatus: 'APPROVED', afterTaskId: null }); // desfaz a publicação, sem motivo
  assert.deepEqual([stored(AP).publishedAt, stored(AP).publishedUrl, stored(AP).approvedAt], [null, null, approvedAt]);
});

test('publicada aparece como Publicado no link de acompanhamento do pedido', async () => {
  seedRequest(w);
  Object.assign(stored(AP), { requestId: REQUEST_ID, requestItemId: ITEM_A });
  await svc.publish(ana, AP, { publishedAt: '2026-12-24T12:00:00.000Z' });
  assert.equal(stored(AP).publishedAt.toISOString(), '2026-12-24T12:00:00.000Z');
  assert.equal((await w.tracking.getByToken(TENANT, TOKEN)).items[0].task?.status, 'PUBLISHED');
});

test('cancelar e reabrir são da coordenação, com motivo; reaberta volta para o fim de A fazer', async () => {
  await assert.rejects(svc.cancel(ana, P1, { reason: 'x' }), ForbiddenException);
  await assert.rejects(svc.reopen(ana, CA), ForbiddenException);
  await svc.cancel(coord, P1, { reason: 'evento adiado' });
  assert.deepEqual(
    [stored(P1).status, stored(P1).cancelReason, stored(P1).position, last().kind, last().meta],
    ['CANCELED', 'evento adiado', 1000, 'CANCELED', { reason: 'evento adiado' }],
  );
  assert.ok(stored(P1).canceledAt);
  await assert.rejects(svc.cancel(coord, P1, { reason: 'x' }), ConflictException);
  await assert.rejects(svc.reopen(coord, P2), ConflictException);
  await svc.reopen(coord, CA);
  assert.deepEqual(
    [stored(CA).status, stored(CA).position, stored(CA).canceledAt, stored(CA).cancelReason, last().kind, last().toStatus],
    ['TODO', 2000, null, null, 'REOPENED', 'TODO'],
  );
  assert.deepEqual(w.audit.map((a) => a.action), ['CANCEL', 'REOPEN']);
});

test('systemMove põe no topo, sem autor, e não aplica a tabela das pessoas', async () => {
  await svc.systemMove(AP, 'IN_APPROVAL', { version: 2 });
  assert.deepEqual(
    [stored(AP).status, stored(AP).position, stored(AP).approvedAt, last().actor, last().meta],
    ['IN_APPROVAL', 0, null, null, { version: 2 }],
  );
  assert.equal(w.audit.at(-1)?.actor, null);
  await assert.rejects(svc.systemMove(CA, 'APPROVED'), ConflictException);
  const count = w.recorded.length;
  await svc.systemMove(AP, 'IN_APPROVAL'); // mesma coluna: nada
  assert.deepEqual([w.recorded.length, stored(AP).position], [count, 0]);
});

test('corpos: cancelar não é destino de move; motivo de 1 a 255; link http(s)', async () => {
  assert.ok(await messages(MoveTaskDto, { toStatus: 'CANCELED', afterTaskId: null }));
  assert.ok(await messages(MoveTaskDto, { toStatus: 'TODO' })); // a âncora é obrigatória, mesmo nula
  assert.equal(await messages(MoveTaskDto, { toStatus: 'TODO', afterTaskId: null }), null);
  for (const reason of ['', ' ', 'x'.repeat(256)]) assert.ok(await messages(CancelTaskDto, { reason }));
  for (const body of [{ publishedUrl: 'javascript:alert(1)' }, { publishedUrl: `https://e.com/${'x'.repeat(500)}` }, { publishedAt: 'ontem' }]) {
    assert.ok(await messages(PublishTaskDto, body), JSON.stringify(body));
  }
  assert.equal(await messages(PublishTaskDto, {}), null);
});
