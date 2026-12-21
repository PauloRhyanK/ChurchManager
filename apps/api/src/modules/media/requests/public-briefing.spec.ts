import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { GoneException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { allowedPerMinute, ASSET_X, asset, BODY, newRow, NOW, TENANT, world, type World } from '../settings/testing';
import { PublicMediaRequestsController } from './public-media-requests.controller';

const EVENT = '55555555-5555-4555-8555-555555555555';
const ASSET_1 = '66666666-6666-4666-8666-666666666666';
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

let w: World;
beforeEach(() => {
  w = world();
  // Para o GET /briefing: um tipo oculto; o evento que aparece, um já passado e um não publicado.
  w.db.rows.mediaPieceType.push(
    newRow('mediaPieceType', { tenantId: TENANT.id, name: 'Tipo oculto', showInBriefing: false, sortOrder: 6 }),
  );
  w.db.rows.event.push(
    newRow('event', {
      id: EVENT,
      tenantId: TENANT.id,
      title: 'Retiro de teste',
      date: new Date('2027-01-15T00:00:00Z'),
      timeStart: new Date('1970-01-01T19:00:00Z'),
      location: 'Sítio Exemplo',
      published: true,
    }),
    newRow('event', { tenantId: TENANT.id, title: 'Culto passado', date: new Date('2026-12-19T00:00:00Z'), timeStart: null, location: null, published: true }),
    newRow('event', { tenantId: TENANT.id, title: 'Rascunho', date: new Date('2027-02-01T00:00:00Z'), timeStart: null, location: null, published: false }),
  );
});

test('limite por IP: 3 envios por minuto; leituras e anexos, 30', async () => {
  assert.equal(await allowedPerMinute(PublicMediaRequestsController, 'submitBriefing'), 3);
  for (const h of ['getBriefing', 'beginUpload', 'completeUpload'])
    assert.equal(await allowedPerMinute(PublicMediaRequestsController, h), 30, h);
});
test('GET /briefing: só tipos ativos e visíveis, sem checklist nem cadeia; eventos publicados de hoje em diante; desligado, 404', async () => {
  const form = await w.briefing.getForm(TENANT, NOW);   // semeados: um tipo oculto, um evento passado, um não publicado
  assert.deepEqual(Object.keys(form.pieceTypes[0]).sort(), ['description', 'extraQuestions', 'id', 'minLeadDays', 'name']);
  assert.ok(!form.pieceTypes.some((t) => t.name === 'Tipo oculto'));
  assert.deepEqual(form.events, [{ id: EVENT, title: 'Retiro de teste', startsAt: '2027-01-15T19:00:00-03:00', location: 'Sítio Exemplo' }]);
  w.db.rows.mediaWorkflowSettings[0].briefingEnabled = false;
  await assert.rejects(w.briefing.getForm(TENANT, NOW), NotFoundException);
});
test('pedido com duas peças e um anexo: número, link e anexo ligado ao pedido', async () => {
  const { formToken, batchId } = w.tokens.issue(TENANT.id, NOW);
  w.db.rows.mediaAsset.push(asset({ id: ASSET_1, uploadBatchId: batchId }));
  const res = await w.briefing.submit(TENANT, { ...BODY, formToken, attachmentIds: [ASSET_1] }, NOW);
  assert.equal(res.number, 1);
  assert.match(res.trackingUrl, /\/p\/igreja-teste\/pedido\/[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([w.db.rows.mediaRequest[0].origin, w.db.rows.mediaRequestItem.length], ['PUBLIC_FORM', 2]);
  assert.deepEqual(w.db.rows.mediaRequestAttachment.map((a) => a.assetId), [ASSET_1]);
});
test('campo-armadilha preenchido: responde como se tivesse gravado e não toca no banco', async () => {
  const res = await w.briefing.submit(TENANT, { ...BODY, formToken: 'qualquer', website: 'https://spam.exemplo.org' }, NOW);
  assert.deepEqual([res, w.db.writes], [{ number: 0, urgent: false, trackingUrl: '' }, []]);
});
test('formToken vencido: 410 no envio e no anexo', async () => {
  const { formToken } = w.tokens.issue(TENANT.id, new Date('2026-12-20T12:00:00Z'));   // NOW é 15:00
  await assert.rejects(w.briefing.submit(TENANT, { ...BODY, formToken }, NOW), GoneException);
  await assert.rejects(w.briefing.beginUpload(TENANT, { formToken, fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10 }), GoneException);
});
test('anexo: só imagem ou PDF, até 20 MB, até 10 por formulário; de outro lote não conclui', async () => {
  const { formToken, batchId } = w.tokens.issue(TENANT.id);
  const file = (over: object) => ({ formToken, fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1024, ...over });
  for (const bad of [{ fileName: 'a.mp4', contentType: 'video/mp4' }, { sizeBytes: 20_971_521 }])
    await assert.rejects(w.briefing.beginUpload(TENANT, file(bad)), UnprocessableEntityException);
  await w.briefing.beginUpload(TENANT, file({}));
  assert.equal(w.uploads.calls.length, 1);   // conferir aqui origem REQUEST, inLibrary false e o lote, com os nomes reais do contexto
  assert.deepEqual(w.uploads.calls[0].ctx, {
    tenantId: TENANT.id,
    source: 'REQUEST',
    inLibrary: false,
    uploadedBy: null,
    uploadBatchId: batchId,
    limits: { accept: ['jpg', 'png', 'webp', 'pdf'], maxBytes: { IMAGE: 20_971_520, DOCUMENT: 20_971_520 } },
    exactSize: true,
  });
  w.db.rows.mediaAsset.push(...Array.from({ length: 10 }, (_, n) => asset({ id: `a${n}`, uploadBatchId: batchId })), asset({ id: ASSET_X, uploadBatchId: 'outro-lote' }));
  await assert.rejects(w.briefing.beginUpload(TENANT, file({})), UnprocessableEntityException);
  await assert.rejects(w.briefing.completeUpload(TENANT, ASSET_X, { formToken }), NotFoundException);
});
test('limpeza: só apaga anexo sem pedido e com mais de 24 horas', async () => {
  w.db.rows.mediaAsset.push(asset({ id: 'velho-solto', createdAt: hoursAgo(25) }), asset({ id: 'novo-solto', createdAt: hoursAgo(2) }),
    asset({ id: 'velho-ligado', createdAt: hoursAgo(25) }));
  w.db.rows.mediaRequestAttachment.push({ requestId: 'r1', assetId: 'velho-ligado', tenantId: TENANT.id });
  assert.equal(await w.cleanup.run(NOW), 1);
  assert.deepEqual(w.db.rows.mediaAsset.map((a) => a.id).sort(), ['novo-solto', 'velho-ligado']);
});
