import 'reflect-metadata';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import {
  adminUserRow,
  asset,
  BODY,
  check,
  COORD,
  member,
  messages,
  newRow,
  NOW,
  OTHER_TENANT,
  parse,
  PIECE_TYPE_IDS,
  REQUEST_ID,
  savedRequest,
  seedRequest,
  setStatus,
  TENANT,
  TOKEN,
  world,
  type World,
} from '../settings/testing';
import { ListRequestsQueryDto, MessageDto, RejectRequestDto, RequestBodyDto, RequestInfoDto, UpdateRequestDto } from './media-requests.dto';
import { MediaRequestsController } from './media-requests.controller';

const READS = ['list', 'stats', 'form', 'get'];
const WRITES = ['create', 'update', 'requestInfo', 'message', 'reject'];

let w: World;
beforeEach(() => {
  w = world();
  seedRequest(w);
});

test('pedidos: só MEDIA, mesmo EDIT, recebe 403 em tudo; MEDIA_ADMIN VIEW lê e não escreve', () => {
  for (const m of [...READS, ...WRITES])
    assert.throws(() => check(MediaRequestsController, m, member({ MEDIA: 'EDIT' })), ForbiddenException, m);
  const viewer = member({ MEDIA_ADMIN: 'VIEW' });
  for (const m of READS) assert.equal(check(MediaRequestsController, m, viewer), true, m);
  for (const m of WRITES) assert.throws(() => check(MediaRequestsController, m, viewer), ForbiddenException, m);
});
test('pedir informação: vai para NEEDS_INFO, grava a mensagem da equipe e avisa o solicitante', async () => {
  const d = await w.requests.requestInfo(COORD, REQUEST_ID, { message: 'Qual o valor da inscrição?' });
  assert.deepEqual([d.status, d.messages.at(-1)!.author, d.messages.at(-1)!.authorName], ['NEEDS_INFO', 'TEAM', 'Coordenadora de Teste']);
  assert.deepEqual(w.sent.map((m) => m.to), ['fulano@exemplo.org']);
  await assert.rejects(w.requests.requestInfo(COORD, REQUEST_ID, { message: 'de novo' }), ConflictException);
  assert.deepEqual(w.audit.map((a) => [a.module, a.entityType, a.action]), [['media', 'MediaRequest', 'REQUEST_INFO']]);
  assert.deepEqual(w.audit[0].actor, { id: COORD.userId, name: 'Coordenadora de Teste' });
});
test('recusar exige motivo, e o solicitante lê o motivo no link', async () => {
  assert.ok(await messages(RejectRequestDto, { reason: '' }));
  assert.ok(await messages(RejectRequestDto, {}));
  await w.requests.reject(COORD, REQUEST_ID, { reason: 'Fora do calendário da igreja' });
  assert.equal((await w.tracking.getByToken(TENANT, TOKEN)).rejectReason, 'Fora do calendário da igreja');
  assert.deepEqual(w.audit.map((a) => [a.entityType, a.action]), [['MediaRequest', 'REJECT']]);
  const row = w.db.rows.mediaRequest[0];
  assert.deepEqual([row.status, row.triagedById, row.triagedByName], ['REJECTED', COORD.userId, 'Coordenadora de Teste']);
  assert.ok(row.triagedAt instanceof Date);
  assert.deepEqual(w.sent.map((m) => m.to), ['fulano@exemplo.org']);
});
test('pedido de outra igreja: 404 em tudo', async () => {
  const other = member({ MEDIA_ADMIN: 'EDIT' }, OTHER_TENANT.id);
  await assert.rejects(w.requests.getDetail(other, REQUEST_ID), NotFoundException);
  await assert.rejects(w.requests.patch(other, REQUEST_ID, { title: 'x' }), NotFoundException);
  await assert.rejects(w.requests.reject(other, REQUEST_ID, { reason: 'x' }), NotFoundException);
  await assert.rejects(w.requests.requestInfo(other, REQUEST_ID, { message: 'x' }), NotFoundException);
  await assert.rejects(w.requests.postTeamMessage(other, REQUEST_ID, { body: 'x' }), NotFoundException);
  assert.deepEqual([w.audit.length, w.sent.length, w.db.rows.mediaRequestMessage.length], [0, 0, 1]);
});
test('detalhe remonta o link e o WhatsApp, e não devolve hash nem token cifrado', async () => {
  const d = await w.requests.getDetail(COORD, REQUEST_ID);
  assert.equal(d.trackingUrl, `http://localhost:5173/p/igreja-teste/pedido/${TOKEN}`);
  assert.ok(d.whatsappUrl.startsWith('https://wa.me/5527999990000?text='));
  assert.equal(
    decodeURIComponent(d.whatsappUrl.split('?text=')[1]),
    `Olá, Fulano! Aqui é da comunicação da Igreja Teste. Sobre o seu pedido 37 (Retiro de jovens): ${d.trackingUrl}`,
  );
  assert.ok(!('trackingTokenHash' in d) && !('trackingTokenEnc' in d) && !('tenantId' in d));
  const json = JSON.stringify(d);
  for (const secret of [TENANT.id, w.db.rows.mediaRequest[0].trackingTokenHash, w.db.rows.mediaRequest[0].trackingTokenEnc, 'storageKey'])
    assert.ok(!json.includes(secret), secret);
});
test('detalhe: peças com prazo mínimo, respostas com rótulo, demanda com responsável e anexos', async () => {
  const [item0, item1] = w.db.rows.mediaRequestItem;
  Object.assign(item0, { answers: { formato: 'Feed', chave_solta: 'x' }, lateByDays: 3 });
  const art = w.db.rows.mediaPieceType.find((t) => t.id === PIECE_TYPE_IDS[0])!;
  art.extraQuestions = [{ key: 'formato', label: 'Formato', type: 'TEXT', required: false }];
  w.db.rows.adminUser.push(adminUserRow({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Ana de Teste' }));
  w.db.rows.mediaTask.push(
    newRow('mediaTask', {
      tenantId: TENANT.id, number: 112, requestId: REQUEST_ID, requestItemId: item0.id, title: 'Arte · Retiro',
      status: 'TODO', assigneeId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', dueDate: new Date('2026-12-23T00:00:00.000Z'),
    }),
  );
  const file = asset({ collection: null, tags: [] });
  w.db.rows.mediaAsset.push(file);
  w.db.rows.mediaRequestAttachment.push(newRow('mediaRequestAttachment', { requestId: REQUEST_ID, assetId: file.id, tenantId: TENANT.id }));

  const d = await w.requests.getDetail(COORD, REQUEST_ID);
  const a = d.items.find((i) => i.id === item0.id)!;
  assert.deepEqual(
    [a.pieceTypeName, a.minLeadDays, a.lateByDays, a.answers],
    ['Arte para redes', art.minLeadDays, 3, [{ label: 'Formato', value: 'Feed' }, { label: 'chave_solta', value: 'x' }]],
  );
  assert.deepEqual(a.task, { id: a.task!.id, number: 112, title: 'Arte · Retiro', status: 'TODO', dueDate: '2026-12-23', assignee: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Ana de Teste' } });
  assert.equal(d.items.find((i) => i.id === item1.id)!.task, null);
  assert.deepEqual(d.attachments.map((x) => x.id), [file.id]);
  assert.equal(d.dueDate, '2026-12-30');
  assert.deepEqual(d.ministry, null);
});
test('lista: padrão RECEIVED e NEEDS_INFO, urgentes e data pedida primeiro, com peças', async () => {
  w.db.rows.mediaRequest.push(
    savedRequest({ number: 38, title: 'Culto de Natal', urgent: true, status: 'NEEDS_INFO', dueDate: new Date('2027-01-10T00:00:00.000Z') }),
    savedRequest({ number: 39, title: 'Batismo', dueDate: new Date('2026-12-26T00:00:00.000Z') }),
    savedRequest({ number: 40, title: 'Aceito', status: 'ACCEPTED' }),
    savedRequest({ number: 41, title: 'De outra igreja', tenantId: OTHER_TENANT.id }),
  );
  const page = await w.requests.list(TENANT.id, await parse(ListRequestsQueryDto, {}));
  assert.deepEqual(page.items.map((r) => r.number), [38, 39, 37]);
  assert.deepEqual([page.total, page.page, page.limit], [3, 1, 20]);
  assert.deepEqual(page.items[2].items, [{ pieceTypeName: 'Arte para redes', quantity: 1 }, { pieceTypeName: 'Story', quantity: 1 }]);
  assert.deepEqual(Object.keys(page.items[2]).sort(), ['createdAt', 'dueDate', 'id', 'items', 'ministry', 'ministryOther', 'number', 'requesterName', 'status', 'title', 'urgent']);

  const q = async (raw: object) => (await w.requests.list(TENANT.id, await parse(ListRequestsQueryDto, raw))).items.map((r) => r.number);
  assert.deepEqual(await q({ status: 'ACCEPTED,REJECTED' }), [40]);
  assert.deepEqual(await q({ urgent: 'true' }), [38]);
  assert.deepEqual(await q({ urgent: 'false' }), [39, 37]);
  assert.deepEqual(await q({ q: 'NATAL' }), [38]);
  assert.deepEqual(await q({ q: 'fulano' }), [38, 39, 37]);
  assert.deepEqual(await q({ q: '39' }), [39]);
  assert.deepEqual(await q({ dueFrom: '2026-12-26', dueTo: '2026-12-30' }), [39, 37]);
  assert.deepEqual(await q({ limit: '1', page: '2' }), [39]);
});
test('estatísticas: contagem por situação e urgentes em aberto', async () => {
  w.db.rows.mediaRequest.push(
    savedRequest({ number: 38, urgent: true, status: 'NEEDS_INFO' }),
    savedRequest({ number: 39, urgent: true, status: 'ACCEPTED' }),
    savedRequest({ number: 40, status: 'REJECTED' }),
    savedRequest({ number: 41, tenantId: OTHER_TENANT.id }),
  );
  assert.deepEqual(await w.requests.stats(TENANT.id), {
    RECEIVED: 1, NEEDS_INFO: 1, ACCEPTED: 1, REJECTED: 1, CANCELED: 0, urgentOpen: 1,
  });
});
test('filtro da lista: urgent="false" na query é falso, com ou sem metadados de tipo', async () => {
  const dto = await parse(ListRequestsQueryDto, { urgent: 'false', status: 'RECEIVED, NEEDS_INFO', dueFrom: '2026-12-01' });
  assert.deepEqual([dto.urgent, dto.status], [false, ['RECEIVED', 'NEEDS_INFO']]);
  assert.equal((await parse(ListRequestsQueryDto, { urgent: 'true' })).urgent, true);
  assert.equal((await parse(ListRequestsQueryDto, {})).urgent, undefined);
  for (const bad of [{ urgent: 'talvez' }, { status: 'NADA' }, { ministryId: 'x' }, { dueFrom: '2026-02-30' }, { extra: 1 }])
    assert.notEqual(await messages(ListRequestsQueryDto, bad), null, JSON.stringify(bad));
});
test('filtro da lista: com os metadados do build (tipo Boolean), urgent="false" continua falso', async () => {
  // O tsx não emite `design:type`; no build o `enableImplicitConversion` converte 'false' em true ANTES do `@Transform`.
  const proto = ListRequestsQueryDto.prototype;
  Reflect.defineMetadata('design:type', Boolean, proto, 'urgent');
  Reflect.defineMetadata('design:type', Array, proto, 'status');
  try {
    const dto = await parse(ListRequestsQueryDto, { urgent: 'false', status: 'ACCEPTED,REJECTED' });
    assert.deepEqual([dto.urgent, dto.status], [false, ['ACCEPTED', 'REJECTED']]);
  } finally {
    Reflect.deleteMetadata('design:type', proto, 'urgent');
    Reflect.deleteMetadata('design:type', proto, 'status');
  }
});
test('corrigir: data nova recalcula atraso e urgência, valida limites e audita antes e depois', async () => {
  w.db.rows.mediaRequest[0].urgentReason = 'Evento adiado de última hora';
  const lead = w.db.rows.mediaPieceType.find((t) => t.id === PIECE_TYPE_IDS[0])!.minLeadDays as number;
  const d = await w.requests.patch(COORD, REQUEST_ID, { title: 'Retiro 2027', dueDate: '2026-12-22' }, NOW);
  assert.deepEqual([d.title, d.dueDate, d.urgent], ['Retiro 2027', '2026-12-22', true]);
  assert.equal(d.items.find((i) => i.pieceTypeName === 'Arte para redes')!.lateByDays, lead - 2);
  assert.deepEqual(w.audit.map((a) => [a.module, a.action, a.entityId]), [['media', 'UPDATE', REQUEST_ID]]);
  assert.deepEqual(w.audit[0].before, { title: 'Retiro de jovens', dueDate: '2026-12-30', urgent: false });
  assert.deepEqual(w.audit[0].after, { title: 'Retiro 2027', dueDate: '2026-12-22', urgent: true });

  const back = await w.requests.patch(COORD, REQUEST_ID, { dueDate: '2027-01-30' }, NOW);
  assert.deepEqual([back.urgent, back.urgentReason, back.items.map((i) => i.lateByDays)], [false, 'Evento adiado de última hora', [0, 0]]);
  assert.equal(d.urgentReason, 'Evento adiado de última hora');
  for (const dueDate of ['2026-12-19', '2027-12-21'])
    await assert.rejects(w.requests.patch(COORD, REQUEST_ID, { dueDate }, NOW), BadRequestException, dueDate);
});
test('corrigir: ministério da lista ou escrito (um só), só enquanto aberto', async () => {
  await assert.rejects(w.requests.patch(COORD, REQUEST_ID, { ministryOther: 'Jovens', ministryId: null, eventId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }), BadRequestException);
  const ok = await w.requests.patch(COORD, REQUEST_ID, { ministryOther: 'Adolescentes', channels: ['INSTAGRAM'] });
  assert.deepEqual([ok.ministryOther, ok.channels], ['Adolescentes', ['INSTAGRAM']]);
  await assert.rejects(w.requests.patch(COORD, REQUEST_ID, { ministryId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }), BadRequestException);
  for (const status of ['ACCEPTED', 'REJECTED', 'CANCELED']) {
    setStatus(status);
    await assert.rejects(w.requests.patch(COORD, REQUEST_ID, { title: 'x' }), ConflictException, status);
  }
});
test('corpo da correção: tudo opcional, nada além dos campos permitidos', async () => {
  assert.equal(await messages(UpdateRequestDto, {}), null);
  assert.equal(await messages(UpdateRequestDto, { title: '  Novo  ', dueDate: '2026-12-30', campaignStartDate: null, ministryId: null, ministryOther: 'X', eventId: null, channels: [] }), null);
  for (const bad of [{ title: '' }, { title: null }, { dueDate: null }, { dueDate: '30/12' }, { channels: ['RADIO'] }, { status: 'ACCEPTED' }, { urgent: true }])
    assert.notEqual(await messages(UpdateRequestDto, bad), null, JSON.stringify(bad));
});
test('mensagem da equipe vale em qualquer situação, sem mudar a situação nem mandar e-mail', async () => {
  setStatus('ACCEPTED');
  const d = await w.requests.postTeamMessage(COORD, REQUEST_ID, { body: 'Combinado!' });
  assert.deepEqual([d.status, d.messages.at(-1)!.author, d.messages.at(-1)!.body, d.messages.at(-1)!.authorName], ['ACCEPTED', 'TEAM', 'Combinado!', 'Coordenadora de Teste']);
  assert.deepEqual(w.audit.map((a) => [a.module, a.action]), [['media', 'MESSAGE']]);
  assert.equal(w.sent.length, 0);
});
test('ator sem nome no cadastro vira "Equipe de mídia", nunca o e-mail', async () => {
  w.db.rows.adminUser.find((u) => u.id === COORD.userId)!.name = '   ';
  const d = await w.requests.postTeamMessage(COORD, REQUEST_ID, { body: 'oi' });
  assert.equal(d.messages.at(-1)!.authorName, 'Equipe de mídia');
  assert.equal((await w.requests.actorOf(member({ MEDIA_ADMIN: 'EDIT' }, TENANT.id, 'sem-cadastro'))).name, 'Equipe de mídia');
  assert.ok(!JSON.stringify(w.audit).includes('@exemplo.org'));
});
test('e-mail que falha não desfaz a triagem', async () => {
  w = world({ mailer: { send: async () => { throw new Error('sem chave'); } } });
  seedRequest(w);
  const d = await w.requests.reject(COORD, REQUEST_ID, { reason: 'Fora do escopo' });
  assert.equal(d.status, 'REJECTED');
});
test('situação mudou entre a leitura e a gravação: 409 e nada gravado', async () => {
  const original = w.db.mediaRequest.findFirst;
  w.db.mediaRequest.findFirst = async (args) => {
    const found = await original(args);
    setStatus('CANCELED');
    return found;
  };
  await assert.rejects(w.requests.reject(COORD, REQUEST_ID, { reason: 'x' }), ConflictException);
  assert.deepEqual([w.audit.length, w.sent.length, w.db.rows.mediaRequest[0].rejectReason], [0, 0, null]);
});
test('novo pedido pelo painel: origem PANEL, sem teto por telefone, auditoria com o ator, devolve o detalhe', async () => {
  for (let n = 50; n < 56; n += 1)
    w.db.rows.mediaRequest.push(savedRequest({ number: n, requesterPhone: BODY.requester.phone }));
  const body = await parse(RequestBodyDto, JSON.parse(JSON.stringify(BODY)));
  const d = await w.requests.createFromPanel(COORD, body, NOW);
  assert.deepEqual([d.origin, d.status, d.number > 55, d.items.length], ['PANEL', 'RECEIVED', true, 2]);
  assert.ok(d.trackingUrl.startsWith('http://localhost:5173/p/igreja-teste/pedido/'));
  assert.deepEqual(w.audit.map((a) => [a.module, a.action, a.actor]), [['media', 'CREATE', { id: COORD.userId, name: 'Coordenadora de Teste' }]]);
  assert.equal(w.db.rows.mediaRequestAttachment.length, 0);
});
test('corpo do novo pedido não aceita anexo, token do formulário nem campo-armadilha', async () => {
  assert.equal(await messages(RequestBodyDto, BODY), null);
  for (const extra of [{ attachmentIds: [] }, { formToken: 'x' }, { website: 'x' }])
    assert.notEqual(await messages(RequestBodyDto, { ...BODY, ...extra }), null, JSON.stringify(extra));
});
test('corpos de pedir informação e de mensagem: de 1 a 2.000 e de 1 a 500 caracteres', async () => {
  assert.equal(await messages(RequestInfoDto, { message: ' ok ' }), null);
  assert.equal(await messages(RequestInfoDto, { message: 'a'.repeat(2000) }), null);
  for (const message of ['', '  ', 'a'.repeat(2001), undefined]) assert.notEqual(await messages(RequestInfoDto, { message }), null);
  assert.equal(await messages(RejectRequestDto, { reason: 'a'.repeat(500) }), null);
  assert.notEqual(await messages(RejectRequestDto, { reason: 'a'.repeat(501) }), null);
  assert.equal(await messages(MessageDto, { body: 'oi' }), null);
});

test('contexto do aviso que falha depois do commit: pedir informação e recusar continuam valendo', async () => {
  const warn = mock.method(Logger.prototype, 'warn', () => undefined);
  try {
    w.requests.mailContext = async () => { throw new Error('banco fora / token ilegível'); };
    const info = await w.requests.requestInfo(COORD, REQUEST_ID, { message: 'Qual o valor?' });
    assert.equal(info.status, 'NEEDS_INFO');
    assert.equal(w.db.rows.mediaRequest[0].status, 'NEEDS_INFO');
    setStatus('RECEIVED');
    const rejected = await w.requests.reject(COORD, REQUEST_ID, { reason: 'Fora do escopo' });
    assert.equal(rejected.status, 'REJECTED');
    assert.deepEqual([w.db.rows.mediaRequest[0].status, w.db.rows.mediaRequest[0].rejectReason], ['REJECTED', 'Fora do escopo']);
    assert.equal(w.sent.length, 0);
    assert.equal(warn.mock.callCount(), 2);
  } finally {
    warn.mock.restore();
  }
});
test('o link do e-mail usa o slug atual da igreja, não o do token de login', async () => {
  w.db.rows.tenant.find((t) => t.id === TENANT.id)!.slug = 'igreja-renomeada';
  await w.requests.requestInfo(COORD, REQUEST_ID, { message: 'Qual o valor?' });
  assert.ok((w.sent[0].html + (w.sent[0].text ?? '')).includes('/p/igreja-renomeada/pedido/'));
});
