import 'reflect-metadata';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import {
  ANA,
  check,
  COORD,
  EVENT,
  ITEM_A,
  ITEM_B,
  member,
  messages,
  MINISTRY,
  OTHER_TENANT,
  OUTSIDER,
  parse,
  REQUEST_ID,
  seedAcceptScenario,
  setStatus,
  TENANT,
  TOKEN,
  world,
  type World,
} from '../settings/testing';
import { AcceptRequestDto, ListTasksQueryDto } from './media-requests.dto';
import { MediaRequestsController } from './media-requests.controller';
import { MediaTasksListController } from './media-tasks-list.controller';

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const BOTH = { items: [
  { requestItemId: ITEM_A, create: true, title: 'Arte · Retiro', assigneeId: ANA, dueDate: '2026-12-23' },
  { requestItemId: ITEM_B, create: true, assigneeId: ANA, dueDate: '2026-12-23' } ] };

let w: World;
const created = () => w.db.rows.mediaTask.filter((t) => t.requestId === REQUEST_ID);
beforeEach(() => {
  w = world();
  seedAcceptScenario(w);
});

test('aceitar duas peças cria duas demandas em TODO, no fim da coluna, com responsável e prazo', async () => {
  const d = await w.accept.accept(COORD, REQUEST_ID, BOTH);
  assert.equal(d.status, 'ACCEPTED');
  assert.deepEqual(created().map((t) => [t.number, t.status, t.position, t.assigneeId, ymd(t.dueDate), t.urgent]),
    [[112, 'TODO', 4000, ANA, '2026-12-23', true], [113, 'TODO', 5000, ANA, '2026-12-23', true]]);
  assert.deepEqual([created()[0].channels, created()[0].ministryId, created()[0].eventId], [['INSTAGRAM', 'WHATSAPP'], MINISTRY, EVENT]);
  assert.deepEqual([created()[1].title, created()[1].description], ['Story · Retiro de teste', 'Quantidade: 3']);
  assert.equal(created()[0].description, null);
  assert.deepEqual(w.db.rows.mediaTaskChecklistItem.map((c) => [c.text, c.sortOrder]), [['Revisar texto', 0], ['Exportar', 1]]);
  assert.deepEqual(w.db.rows.mediaTaskEvent.map((e) => [e.kind, e.toStatus, e.actorName]),
    [['CREATED', 'TODO', 'Coordenadora de Teste'], ['CREATED', 'TODO', 'Coordenadora de Teste']]);
  assert.deepEqual(w.audit.map((a) => [a.entityType, a.action]), [['MediaRequest', 'APPROVE']]);
  assert.deepEqual(w.audit[0].meta, { taskIds: created().map((t) => t.id) });
  assert.ok(w.db.locks.includes('media-task-' + TENANT.id));
  const row = w.db.rows.mediaRequest[0];
  assert.deepEqual([row.triagedById, row.triagedByName], [COORD.userId, 'Coordenadora de Teste']);
});
test('depois do aceite, o link mostra o andamento de cada peça', async () => {
  await w.accept.accept(COORD, REQUEST_ID, BOTH);
  assert.deepEqual((await w.tracking.getByToken(TENANT, TOKEN)).items.map((i) => i.task), [
    { number: 112, status: 'TODO', dueDate: '2026-12-23' }, { number: 113, status: 'TODO', dueDate: '2026-12-23' }]);
});
test('só uma peça marcada: a outra fica sem demanda; prazo e título vêm do pedido; nota vira mensagem da equipe', async () => {
  const d = await w.accept.accept(COORD, REQUEST_ID, {
    items: [{ requestItemId: ITEM_B, create: true }, { requestItemId: ITEM_A, create: false }],
    note: 'Começamos amanhã.',
  });
  assert.deepEqual(created().map((t) => [t.number, t.title, t.assigneeId, ymd(t.dueDate), t.position]),
    [[112, 'Story · Retiro de teste', null, '2026-12-30', 4000]]);
  assert.equal(d.items.find((i) => i.id === ITEM_A)!.task, null);
  assert.deepEqual([d.messages.at(-1)!.author, d.messages.at(-1)!.body], ['TEAM', 'Começamos amanhã.']);
  assert.deepEqual(w.sent.map((m) => m.to), ['fulano@exemplo.org']);
});
test('segundo aceite do mesmo pedido: 409 e nenhuma demanda a mais', async () => {
  await w.accept.accept(COORD, REQUEST_ID, BOTH);
  await assert.rejects(w.accept.accept(COORD, REQUEST_ID, BOTH), ConflictException);
  assert.equal(created().length, 2);
});
test('outro aceite passou na frente depois da leitura: 409 e nada é criado', async () => {
  const real = w.db.mediaRequest.updateMany;
  w.db.mediaRequest.updateMany = async (args) => {
    setStatus('ACCEPTED');
    return real(args);
  };
  await assert.rejects(w.accept.accept(COORD, REQUEST_ID, BOTH), ConflictException);
  assert.deepEqual([created().length, w.audit.length, w.sent.length], [0, 0, 0]);
});
test('pedido recusado não aceita; pedido de outra igreja é 404', async () => {
  setStatus('REJECTED');
  await assert.rejects(w.accept.accept(COORD, REQUEST_ID, BOTH), ConflictException);
  setStatus('RECEIVED');
  await assert.rejects(w.accept.accept(member({ MEDIA_ADMIN: 'EDIT' }, OTHER_TENANT.id), REQUEST_ID, BOTH), NotFoundException);
  assert.equal(created().length, 0);
});
test('nenhuma peça marcada, peça de outro pedido ou responsável fora da equipe: 400 e nada é criado', async () => {
  const foreign = '99999999-9999-4999-8999-999999999999';
  for (const items of [
    [{ requestItemId: ITEM_A, create: false }],
    [{ requestItemId: ITEM_A, create: true }, { requestItemId: foreign, create: true }],
    [{ requestItemId: ITEM_A, create: true, assigneeId: OUTSIDER }],
  ])
    await assert.rejects(w.accept.accept(COORD, REQUEST_ID, { items }), BadRequestException);
  await assert.rejects(
    w.accept.accept(COORD, REQUEST_ID, { items: [{ requestItemId: ITEM_A, create: true, assigneeId: OUTSIDER }] }),
    (e: BadRequestException) => JSON.stringify(e.getResponse()).includes('items.0.assigneeId precisa ser alguém da equipe de mídia'),
  );
  assert.deepEqual([created().length, w.db.rows.mediaTaskEvent.length, w.audit.length, w.sent.length], [0, 0, 0, 0]);
  assert.equal(w.db.rows.mediaRequest[0].status, 'RECEIVED');
});
test('corpo: de 1 a 8 peças, sem repetir, prazo AAAA-MM-DD, nota até 2.000', async () => {
  assert.ok(await messages(AcceptRequestDto, { items: [] }));
  assert.ok(await messages(AcceptRequestDto, { items: [{ requestItemId: ITEM_A, create: true }, { requestItemId: ITEM_A, create: false }] }));
  assert.ok(await messages(AcceptRequestDto, { items: [{ requestItemId: ITEM_A, create: true, dueDate: '23/12/2026' }] }));
  assert.ok(await messages(AcceptRequestDto, { items: [{ requestItemId: ITEM_A, create: true }], note: 'x'.repeat(2001) }));
  assert.ok(await messages(AcceptRequestDto, { items: [{ requestItemId: ITEM_A, create: true, tenantId: 'x' }] }));
  assert.equal(await messages(AcceptRequestDto, BOTH), null);
});
test('rotas: aceitar exige MEDIA_ADMIN EDIT; a lista de demandas, MEDIA VIEW', () => {
  assert.throws(() => check(MediaRequestsController, 'accept', member({ MEDIA_ADMIN: 'VIEW' })), ForbiddenException);
  assert.throws(() => check(MediaRequestsController, 'accept', member({ MEDIA: 'EDIT' })), ForbiddenException);
  assert.equal(check(MediaRequestsController, 'accept', member({ MEDIA_ADMIN: 'EDIT' })), true);
  assert.equal(check(MediaTasksListController, 'list', member({ MEDIA: 'VIEW' })), true);
});
test('GET /tasks: quem tem só MEDIA VIEW recebe apenas as dele, mesmo pedindo as de outra pessoa', async () => {
  await w.accept.accept(COORD, REQUEST_ID, BOTH);
  const viewer = member({ MEDIA: 'VIEW' }, TENANT.id, OUTSIDER);
  assert.equal((await w.tasksList.list(viewer, { page: 1, limit: 20, assigneeId: ANA })).total, 0);
  assert.equal((await w.tasksList.list(member({ MEDIA: 'EDIT' }), { page: 1, limit: 20 })).total, 3);
  assert.throws(() => check(MediaTasksListController, 'list', member({ CHURCH: 'EDIT' })), ForbiddenException);
});
test('GET /tasks: quem vê só as dele recebe as dele; equipe filtra por responsável, situação, pedido e busca', async () => {
  await w.accept.accept(COORD, REQUEST_ID, BOTH);
  const ana = member({ MEDIA: 'VIEW' }, TENANT.id, ANA);
  assert.deepEqual((await w.tasksList.list(ana, { page: 1, limit: 20 })).items.map((t) => t.number), [112, 113]);
  const team = member({ MEDIA: 'EDIT' });
  const all = await w.tasksList.list(team, { page: 1, limit: 20 });
  assert.deepEqual(all.items.map((t) => t.number), [112, 113, 111]); // com prazo primeiro; sem prazo por último
  assert.deepEqual(all.items[0], {
    id: all.items[0].id, number: 112, title: 'Arte · Retiro', pieceTypeName: 'Arte para redes', status: 'TODO', urgent: true,
    assignee: { id: ANA, name: 'Ana de Teste' }, dueDate: '2026-12-23', request: { id: REQUEST_ID, number: 37 },
  });
  assert.deepEqual([all.items[2].assignee, all.items[2].request, all.items[2].pieceTypeName], [null, null, null]);
  const ids = async (q: object) => (await w.tasksList.list(team, { page: 1, limit: 20, ...q })).items.map((t) => t.number);
  assert.deepEqual(await ids({ assigneeId: ANA }), [112, 113]);
  assert.deepEqual(await ids({ status: ['IN_PROGRESS'] }), []);
  assert.deepEqual(await ids({ requestId: REQUEST_ID, q: 'story' }), [113]);
  assert.deepEqual(await ids({ q: '111' }), [111]);
  assert.deepEqual(await ids({ limit: 1, page: 2 }), [113]);
  const json = JSON.stringify(all);
  for (const secret of ['storageKey', 'trackingToken', TENANT.id]) assert.ok(!json.includes(secret), secret);
});
test('GET /tasks: filtros da query chegam como lista e a busca não aceita lixo', async () => {
  const q = await parse(ListTasksQueryDto, { status: 'TODO,IN_PROGRESS', page: '1' });
  assert.deepEqual(q.status, ['TODO', 'IN_PROGRESS']);
  assert.ok(await messages(ListTasksQueryDto, { status: 'NADA' }));
  assert.ok(await messages(ListTasksQueryDto, { assigneeId: 'x' }));
});

test('contexto do aviso falha depois do commit: o aceite vale, as demandas existem e nada é lançado', async () => {
  const warn = mock.method(Logger.prototype, 'warn', () => undefined);
  try {
    w.requests.mailContext = async () => { throw new Error('banco fora'); };
    const d = await w.accept.accept(COORD, REQUEST_ID, BOTH);
    assert.equal(d.status, 'ACCEPTED');
    assert.equal(created().length, 2);
    assert.equal(w.sent.length, 0);
    assert.equal(warn.mock.callCount(), 1);
  } finally {
    warn.mock.restore();
  }
});
