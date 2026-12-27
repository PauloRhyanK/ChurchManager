import 'reflect-metadata';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { asset, check, member, messages, newRow, parse, PIECE_TYPE_IDS, REQUEST_ID, ITEM_A, seedRequest, TENANT } from '../settings/testing';
import { BoardQueryDto, ListTasksQueryDto } from './dto/task-query.dto';
import { TasksController } from './tasks.controller';
import { ana, bia, coord, day, SUSPENDED, taskWorld, type TaskWorld, TENANT_A, u1, u2 } from './testing';

const T_U2 = 't-u2';
const T_SUSP = 't-susp';
const PAGE = { page: 1, limit: 20 };
let w: TaskWorld;

beforeEach(() => {
  w = taskWorld();
  w.task(T_U2, { assigneeId: 'u2' });
  w.task(T_SUSP, { assigneeId: SUSPENDED });
});

test('404 para a demanda de outra pessoa e de outra igreja; VIEW só recebe as próprias nas três visões', async () => {
  const svc = w.read;
  await assert.rejects(svc.detail(u1, T_U2), NotFoundException);
  await assert.rejects(svc.detail(bia, T_U2), NotFoundException);
  await assert.rejects(w.activity.activity(u1, T_U2, PAGE), NotFoundException);
  assert.deepEqual((await svc.detail(u2, T_U2)).permissions, { canAct: true, canEdit: false, canAdmin: false });
  assert.equal((await svc.detail(ana, T_SUSP)).assignee?.name, 'Rui'); // responsável suspenso continua aparecendo
  w.seen.length = 0;
  await svc.board(u1, { assigneeId: 'u2' }); // pedir outro responsável não abre nada
  await svc.list(u1, { ...PAGE, assigneeId: 'u2' });
  await svc.calendar(u1, { from: '2026-12-01', to: '2026-12-31' });
  assert.ok(w.seen.length >= 3);
  for (const where of w.seen) assert.deepEqual([where.tenantId, where.assigneeId], [TENANT_A, 'u1']);
});

test('quadro: seis colunas na ordem, por posição; Publicado traz os 20 mais recentes e o total', async () => {
  w.task('b', { status: 'IN_PROGRESS', position: 2000 });
  w.task('a', { status: 'IN_PROGRESS', position: 1000, assigneeId: 'ana' });
  w.task('fora', { status: 'CANCELED' });
  for (let i = 1; i <= 22; i += 1) w.task(`p${i}`, { status: 'PUBLISHED', publishedAt: new Date(2026, 10, i) });
  w.rows.mediaTaskChecklistItem.push(
    ...[true, false, false].map((done) => newRow('mediaTaskChecklistItem', { tenantId: TENANT_A, taskId: 'a', text: 'x', done })),
  );
  w.comments.push({ id: 'c1', tenantId: TENANT_A, taskId: 'a', authorId: 'ana', authorName: 'Ana', body: 'oi', createdAt: new Date() });

  const { columns } = await w.read.board(ana, {});
  assert.deepEqual(columns.map((c) => [c.status, c.total, c.cards.length]), [
    ['TODO', 2, 2], ['IN_PROGRESS', 2, 2], ['IN_APPROVAL', 0, 0], ['CHANGES_REQUESTED', 0, 0], ['APPROVED', 0, 0], ['PUBLISHED', 22, 20],
  ]);
  assert.deepEqual([columns[1].cards.map((c) => c.id), columns[5].cards[0].id], [['a', 'b'], 'p22']);
  const card = columns[1].cards[0];
  assert.deepEqual([card.checklist, card.commentCount, card.thumbUrl, card.approval, card.canAct], [{ done: 1, total: 3 }, 1, null, null, true]);
  const mine = await w.read.board(ana, { assigneeId: 'me' });
  assert.deepEqual(mine.columns.flatMap((c) => c.cards.map((t) => t.id)), ['a']);
});

test('lista: canceladas só quando pedidas; sem prazo no fim; filtros de situação, pedido e busca', async () => {
  w.task('late', { dueDate: day('2020-01-02'), title: 'Story do retiro', requestId: REQUEST_ID });
  w.task('soon', { dueDate: day('2020-01-01'), status: 'IN_PROGRESS' });
  w.task('gone', { status: 'CANCELED', dueDate: day('2019-01-01') });
  const ids = async (q: object) => (await w.read.list(ana, { ...PAGE, ...q })).items.map((t) => t.id);
  assert.deepEqual(await ids({}), ['soon', 'late', T_U2, T_SUSP]);
  assert.deepEqual(await ids({ includeCanceled: true }), ['gone', 'soon', 'late', T_U2, T_SUSP]);
  assert.deepEqual(await ids({ status: ['CANCELED'] }), ['gone']);
  assert.deepEqual(await ids({ requestId: REQUEST_ID, q: 'STORY' }), ['late']);
  assert.deepEqual(await ids({ q: '2' }), [T_SUSP]); // número da demanda
  assert.deepEqual(await ids({ dueState: 'LATE' }), ['soon', 'late']);
  assert.deepEqual(await ids({ sort: 'number', order: 'desc' }), ['soon', 'late', T_SUSP, T_U2]);
  assert.deepEqual(await ids({ limit: 1, page: 2 }), ['late']);
});

test('calendário: prazo ou publicação no intervalo, sem canceladas; mais de 62 dias é 400', async () => {
  w.task('due', { dueDate: day('2026-12-31') });
  w.task('pub', { dueDate: day('2026-11-01'), publishDate: day('2026-12-01') });
  w.task('out', { dueDate: day('2027-01-01') });
  w.task('gone', { status: 'CANCELED', dueDate: day('2026-12-10') });
  const items = await w.read.calendar(ana, { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(items.map((i) => [i.id, i.dueDate, i.publishDate]).sort(), [['due', '2026-12-31', null], ['pub', '2026-11-01', '2026-12-01']]);
  await assert.rejects(w.read.calendar(ana, { from: '2026-12-01', to: '2027-02-02' }), BadRequestException);
  await assert.rejects(w.read.calendar(ana, { from: '2026-12-02', to: '2026-12-01' }), BadRequestException);
});

test('cartão aberto: resumo do pedido com rótulos, sem telefone, e os materiais', async () => {
  seedRequest(w);
  Object.assign(w.rows.mediaPieceType.find((t) => t.id === PIECE_TYPE_IDS[0])!, {
    extraQuestions: [{ key: 'formato', label: 'Formato', type: 'TEXT', required: false }],
  });
  Object.assign(w.rows.mediaRequestItem.find((i) => i.id === ITEM_A)!, { answers: { formato: 'Feed' }, notes: 'Com logo' });
  w.task('req', { requestId: REQUEST_ID, requestItemId: ITEM_A, pieceTypeId: PIECE_TYPE_IDS[0], assigneeId: 'u1', createdById: 'ana', createdByName: 'Ana' });
  w.rows.mediaAsset.push(
    { ...asset({ id: 'anexo', title: 'referencia.jpg' }), collection: null, tags: [] },
    { ...asset({ id: 'logo', title: 'logo.png', inLibrary: true }), collection: null, tags: [] },
  );
  w.rows.mediaRequestAttachment.push(newRow('mediaRequestAttachment', { tenantId: TENANT_A, requestId: REQUEST_ID, assetId: 'anexo' }));
  w.rows.mediaTaskAsset.push(newRow('mediaTaskAsset', { tenantId: TENANT_A, taskId: 'req', assetId: 'logo' }));
  w.rows.mediaTaskChecklistItem.push(newRow('mediaTaskChecklistItem', { id: 'k1', tenantId: TENANT_A, taskId: 'req', text: 'Feed' }));

  const d = await w.read.detail(u1, 'req');
  assert.deepEqual(
    [d.briefing?.number, d.briefing?.requesterName, d.briefing?.answers, d.briefing?.itemNotes, d.briefing?.attachments.map((a) => a.id)],
    [37, 'Fulano de Teste', [{ label: 'Formato', value: 'Feed' }], 'Com logo', ['anexo']],
  );
  assert.deepEqual([d.pieceTypeName, d.request, d.createdBy], ['Arte para redes', { id: REQUEST_ID, number: 37 }, { id: 'ana', name: 'Ana' }]);
  assert.deepEqual([d.checklist, d.assets.map((a) => a.id), d.deliverables], [[{ id: 'k1', text: 'Feed', done: false, sortOrder: 0 }], ['logo'], []]);
  const json = JSON.stringify(d);
  for (const secret of ['27999990000', 'fulano@exemplo.org', 'storageKey', 'trackingToken', TENANT.id]) assert.ok(!json.includes(secret), secret);
  assert.equal((await w.read.detail(ana, T_U2)).briefing, null);
});

test('linha do tempo: conversa e histórico juntos, mais recente primeiro, paginados', async () => {
  const at = (m: number) => new Date(`2026-12-20T12:0${m}:00Z`);
  const event = (m: number, over: object) => newRow('mediaTaskEvent', { id: `e${m}`, tenantId: TENANT_A, taskId: T_U2, kind: 'CREATED', createdAt: at(m), ...over });
  w.rows.mediaTaskEvent.push(event(1, { actorName: 'Ana' }), event(3, { kind: 'DUE_REMINDER' }));
  w.comments.push(...[2, 4].map((m) => ({ id: `c${m}`, tenantId: TENANT_A, taskId: T_U2, authorId: 'u2', authorName: 'Dois', body: `m${m}`, createdAt: at(m) })));
  const page = (user: typeof ana, n: number) => w.activity.activity(user, T_U2, { page: n, limit: 3 });
  const first = await page(ana, 1);
  assert.deepEqual([first.total, first.items.map((i) => i.id)], [4, ['c4', 'e3', 'c2']]);
  assert.deepEqual([first.items[1].authorName, first.items.map((i) => i.canDelete)], ['Sistema', [false, false, false]]);
  assert.deepEqual((await page(ana, 2)).items.map((i) => i.id), ['e1']);
  assert.deepEqual((await page(u2, 1)).items.map((i) => i.canDelete), [true, false, true]); // autor
  assert.deepEqual((await page(coord, 1)).items.map((i) => i.canDelete), [true, false, true]); // coordenação
});

test('rotas pedem MEDIA VIEW; filtros da query são conferidos', async () => {
  for (const handler of ['board', 'list', 'calendar', 'get', 'activity']) {
    assert.equal(check(TasksController, handler, member({ MEDIA: 'VIEW' })), true);
    assert.throws(() => check(TasksController, handler, member({ CHURCH: 'EDIT' })), ForbiddenException);
  }
  const q = await parse(ListTasksQueryDto, { status: 'TODO,IN_PROGRESS', page: '1', urgent: 'false', assigneeId: 'me' });
  assert.deepEqual([q.status, q.page, q.urgent, q.assigneeId], [['TODO', 'IN_PROGRESS'], 1, false, 'me']);
  for (const body of [{ status: 'NADA' }, { assigneeId: 'x' }, { sort: 'title' }, { dueState: 'x' }]) {
    assert.ok(await messages(ListTasksQueryDto, body), JSON.stringify(body));
  }
  assert.ok(await messages(BoardQueryDto, { requestId: REQUEST_ID }));
});
