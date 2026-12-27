import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { allowedPerMinute, messages, NOW, OTHER_TENANT, REQUEST_ID, seedAcceptedWithTask, seedRequest, setStatus, TENANT, TOKEN, world, type World } from '../settings/testing';
import { MessageDto } from './media-requests.dto';
import { PublicMediaRequestsController } from './public-media-requests.controller';

let w: World;
beforeEach(() => {
  w = world();
  seedRequest(w);
});

test('token inventado, malformado ou de outra igreja: 404', async () => {
  for (const bad of ['x'.repeat(43), 'curto', TOKEN + 'a'])
    await assert.rejects(w.tracking.getByToken(TENANT, bad), NotFoundException);
  await assert.rejects(w.tracking.getByToken(OTHER_TENANT, TOKEN), NotFoundException);
  await assert.rejects(w.tracking.postMessage(OTHER_TENANT, TOKEN, { body: 'oi' }), NotFoundException);
  await assert.rejects(w.tracking.cancel(OTHER_TENANT, TOKEN), NotFoundException);
});
test('acompanhamento não leva contato, responsável, id nem token', async () => {
  seedAcceptedWithTask({ number: 112, assigneeEmail: 'ana@exemplo.org', dueDate: '2026-12-23' });
  const view = await w.tracking.getByToken(TENANT, TOKEN);
  assert.deepEqual(Object.keys(view).sort(), ['canCancel', 'canReply', 'createdAt', 'dueDate', 'items', 'messages',
    'number', 'rejectReason', 'status', 'title', 'urgent']);
  assert.deepEqual(Object.keys(view.items[0]).sort(), ['pieceType', 'quantity', 'task']);
  assert.deepEqual(view.items[0].task, { number: 112, status: 'TODO', dueDate: '2026-12-23', approvalUrl: null });
  assert.equal(view.items[1].task, null);
  assert.deepEqual(Object.keys(view.messages[0]).sort(), ['author', 'authorName', 'body', 'createdAt']);
  for (const secret of ['27999990000', 'fulano@exemplo.org', 'ana@exemplo.org', REQUEST_ID, w.db.rows.mediaRequest[0].trackingTokenHash, w.db.rows.mediaRequest[0].trackingTokenEnc])
    assert.ok(!JSON.stringify(view).includes(secret), secret);
});
test('resposta em NEEDS_INFO devolve o pedido à entrada e avisa a coordenação', async () => {
  setStatus('NEEDS_INFO');
  const view = await w.tracking.postMessage(TENANT, TOKEN, { body: 'R$ 180' });
  assert.deepEqual([view.status, view.messages.at(-1)!.author], ['RECEIVED', 'REQUESTER']);
  assert.equal(view.messages.at(-1)!.authorName, 'Fulano de Teste');
  assert.deepEqual(w.sent.map((m) => m.to), ['coord@exemplo.org']);
});
test('resposta em RECEIVED só grava a mensagem; e-mail que falha não desfaz', async () => {
  w = world({ mailer: { send: async () => { throw new Error('sem chave'); } } });
  seedRequest(w);
  const view = await w.tracking.postMessage(TENANT, TOKEN, { body: 'oi' });
  assert.deepEqual([view.status, view.messages.length], ['RECEIVED', 2]);
});
test('fechado há 31 dias: canReply falso e a mensagem responde 409', async () => {
  setStatus('ACCEPTED', { triagedAt: new Date('2026-11-19T15:00:00Z') });
  assert.equal((await w.tracking.getByToken(TENANT, TOKEN, NOW)).canReply, false);
  await assert.rejects(w.tracking.postMessage(TENANT, TOKEN, { body: 'oi' }, NOW), ConflictException);
  assert.equal(w.db.rows.mediaRequestMessage.length, 1);
});
test('fechado há 29 dias ainda aceita mensagem, sem mudar a situação', async () => {
  setStatus('REJECTED', { triagedAt: new Date('2026-11-21T15:00:00Z'), rejectReason: 'Fora do escopo' });
  const view = await w.tracking.postMessage(TENANT, TOKEN, { body: 'oi' }, NOW);
  assert.deepEqual([view.status, view.rejectReason, view.messages.length], ['REJECTED', 'Fora do escopo', 2]);
});
test('cancelar: situação, auditoria sem ator e aviso; depois de aceito, 409', async () => {
  const view = await w.tracking.cancel(TENANT, TOKEN);
  assert.deepEqual([view.status, view.canCancel], ['CANCELED', false]);
  assert.equal(w.audit.length, 1);
  assert.deepEqual(
    [w.audit[0].module, w.audit[0].entityType, w.audit[0].entityId, w.audit[0].action, w.audit[0].actor ?? null],
    ['media', 'MediaRequest', REQUEST_ID, 'CANCEL', null],
  );
  assert.deepEqual(w.sent.map((m) => m.to), ['coord@exemplo.org']);
  await assert.rejects(w.tracking.cancel(TENANT, TOKEN), ConflictException);
  setStatus('ACCEPTED');
  await assert.rejects(w.tracking.cancel(TENANT, TOKEN), ConflictException);
  assert.equal(w.audit.length, 1);
});
test('corpo da mensagem: aparado, de 1 a 2.000 caracteres', async () => {
  assert.equal(await messages(MessageDto, { body: '  oi  ' }), null);
  assert.equal(await messages(MessageDto, { body: 'a'.repeat(2000) }), null);
  for (const body of ['', '   ', 'a'.repeat(2001), 5, undefined])
    assert.notEqual(await messages(MessageDto, { body }), null, String(body));
  assert.notEqual(await messages(MessageDto, { body: 'oi', extra: 1 }), null);
});
test('as três rotas ficam no limite padrão de 30 por minuto', async () => {
  for (const h of ['getTracking', 'postMessage', 'cancel'])
    assert.equal(await allowedPerMinute(PublicMediaRequestsController, h), 30, h);
});
