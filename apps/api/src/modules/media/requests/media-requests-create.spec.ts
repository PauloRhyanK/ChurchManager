import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { BadRequestException, HttpException, InternalServerErrorException, Logger } from '@nestjs/common';
import {
  ASSET_X,
  asset,
  BATCH,
  BODY,
  ITEM,
  messages,
  NOW,
  parse,
  savedRequest,
  TENANT,
  VALID,
  world,
  type World,
} from '../settings/testing';
import { type RequestBodyDto, SubmitBriefingDto } from './media-requests.dto';
import { hashTrackingToken } from './request-tokens';

let w: World;
beforeEach(() => {
  w = world();
});

const input = (over: Partial<RequestBodyDto> = {}) => ({
  tenant: TENANT,
  origin: 'PUBLIC_FORM' as const,
  body: { ...BODY, ...over },
  batchId: BATCH,
  now: NOW,
});
const create = (over: Partial<RequestBodyDto> = {}) => w.requests.create(input(over));

test('data fora do prazo: sai urgente, com o atraso de cada peça, e exige justificativa; no prazo, não guarda a justificativa', async () => {
  await assert.rejects(create({ dueDate: '2026-12-24' }), BadRequestException);
  const late = await create({ dueDate: '2026-12-24', urgentReason: 'A data foi confirmada ontem' });
  assert.deepEqual([late.urgent, w.db.rows.mediaRequestItem.map((i) => i.lateByDays)], [true, [3, 1]]);
  const onTime = await create({ urgentReason: 'sobrou' });
  assert.deepEqual([onTime.urgent, w.db.rows.mediaRequest.at(-1)!.urgentReason], [false, null]);
});
test('número segue o maior da igreja e o link leva o token; o banco guarda hash e token cifrado', async () => {
  w.db.rows.mediaRequest.push(savedRequest({ number: 36 }));
  const res = await create({});
  const token = res.trackingUrl.split('/').pop()!;
  const row = w.db.rows.mediaRequest.at(-1)!;
  assert.deepEqual([res.number, res.trackingUrl], [37, `http://localhost:5173/p/igreja-teste/pedido/${token}`]);
  assert.equal(row.trackingTokenHash, hashTrackingToken(token));
  assert.ok(!row.trackingTokenEnc.includes(token));
  assert.deepEqual(w.db.locks, ['media-request-' + TENANT.id]);   // número tirado sob trava da igreja
});
test('sexto pedido aberto do mesmo telefone: 429 com mensagem; a máscara não engana a conta', async () => {
  for (let n = 1; n <= 5; n += 1) w.db.rows.mediaRequest.push(savedRequest({ number: n, requesterPhone: '27999990000' }));
  const dto = await parse(SubmitBriefingDto, { ...VALID, requester: { name: 'Fulano de Teste', phone: '+55 (27) 99999-0000' } });
  assert.equal(dto.requester.phone, '27999990000');
  await assert.rejects(create({ requester: dto.requester }), (e: HttpException) => e.getStatus() === 429 && /5 pedidos em aberto/.test(e.message));
});
test('formulário velho: anexo de outro lote, tipo desativado e pergunta obrigatória sem resposta dão 400 no campo, sem gravar', async () => {
  w.db.rows.mediaAsset.push(asset({ id: ASSET_X, uploadBatchId: 'outro-lote' }));
  await assert.rejects(w.requests.create({ ...input(), attachmentIds: [ASSET_X] }), BadRequestException);
  w.db.rows.mediaPieceType[1].active = false;
  await assert.rejects(create({}), (e: BadRequestException) => /items\.1\.pieceTypeId/.test(JSON.stringify(e.getResponse())));
  w.db.rows.mediaPieceType[1].active = true;
  w.db.rows.mediaPieceType[0].extraQuestions = [{ key: 'formato', label: 'Formato', type: 'SELECT', options: ['Feed'], required: true }];
  await assert.rejects(create({}), (e: BadRequestException) => /items\.0\.answers\.formato/.test(JSON.stringify(e.getResponse())));
  assert.equal(w.db.rows.mediaRequest.length, 0);
});
test('corpo estrito, também nos objetos de dentro; erro aninhado sai como "caminho frase"', async () => {
  assert.equal(await messages(SubmitBriefingDto, VALID), null);
  for (const bad of [{ items: [] }, { items: [{ ...ITEM, quantity: 21 }] }, { referenceLinks: ['javascript:alert(1)'] }, { tenantId: TENANT.id }, { requester: { ...VALID.requester, id: 'x' } }])
    assert.ok(await messages(SubmitBriefingDto, { ...VALID, ...bad }), JSON.stringify(bad));
  assert.ok((await messages(SubmitBriefingDto, { ...VALID, requester: { name: 'Fulano de Teste', phone: '123' } }))?.some((m) => m.startsWith('requester.phone ')));
});
test('Mailer fora do ar: o pedido é gravado e nada é lançado', async () => {
  w = world({ mailer: { send: async () => { throw new InternalServerErrorException('Não foi possível enviar o e-mail.'); } } });
  const res = await create({ requester: { name: 'Fulano de Teste', phone: '27999990000', email: 'fulano@exemplo.org' } });
  assert.deepEqual([res.number, w.db.rows.mediaRequest.length], [1, 1]);
});

test('leitura da lista da equipe falha: o "Recebemos o seu pedido" ainda sai para o solicitante', async () => {
  const error = mock.method(Logger.prototype, 'error', () => undefined);
  try {
    w.workflow.get = async () => { throw new Error('banco fora'); };
    await create({ requester: { name: 'Fulano de Teste', phone: '27999990000', email: 'fulano@exemplo.org' } });
    assert.deepEqual(w.sent.map((m) => m.to), ['fulano@exemplo.org']);
  } finally {
    error.mock.restore();
  }
});
