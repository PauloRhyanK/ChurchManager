import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConflictException, GoneException, Logger } from '@nestjs/common';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { BATCH, LINK, make } from './testing';
import { buildUploadBatchNoticeEmail } from './upload-batch-notice.email';
import { UploadBatchesRoutine } from './upload-batches.routine';

Logger.overrideLogger(false);

test('concluir duas vezes: mesma resposta e um e-mail por destinatário; falha de e-mail não desfaz', async () => {
  const assets = [{ id: 'a1', status: 'IN_REVIEW' }, { id: 'a2', status: 'PROCESSING' }, { id: 'a3', status: 'FAILED' }, { id: 'a4', status: 'UPLOADING' }];
  const { svc, calls, token } = make({ link: { ...LINK, notifyEmails: ['a@exemplo.org', 'b@exemplo.org'] }, batch: BATCH, assets });
  assert.deepEqual([await svc.finish('igreja', 'tok', { batchToken: token }), await svc.finish('igreja', 'tok', { batchToken: token })], [{ received: 2 }, { received: 2 }]);
  assert.deepEqual([calls.sent.map((m) => m.to), calls.upload.map((c) => [c.method, c.assetId])], [['a@exemplo.org', 'b@exemplo.org'], [['cancel', 'a4']]]);
  const falha = make({ link: { ...LINK, notifyEmails: ['a@exemplo.org'] }, batch: BATCH, assets: assets.slice(0, 1), mailFails: true });
  assert.deepEqual(await falha.svc.finish('igreja', 'tok', { batchToken: falha.token }), { received: 1 });
  assert.ok(falha.calls.batchUpdates.some((u) => u.data.finishedAt instanceof Date));
});
test('e-mail do lote: nome escapado, quantidade e atalho de Recebidos', () => {
  const m = buildUploadBatchNoticeEmail({ to: 'a@exemplo.org', churchName: 'Igreja Exemplo', linkTitle: 'Retiro', senderName: '<img src=x onerror=1>', received: 50, receivedUrl: 'https://painel.exemplo/midia/acervo/recebidos' });
  assert.deepEqual([/<img/.test(m.html), /&lt;img src=x onerror=1&gt;/.test(m.html), /50 arquivos/.test(m.html)], [false, true, true]);
  assert.match(m.html, /href="https:\/\/painel\.exemplo\/midia\/acervo\/recebidos"/);
});
test('concluir: lote que já não existe devolve zero; sem nenhum arquivo é apagado sem aviso; link revogado 410', async () => {
  const sumiu = make({ link: LINK });
  assert.deepEqual(await sumiu.svc.finish('igreja', 'tok', { batchToken: sumiu.token }), { received: 0 });
  const vazio = make({ link: { ...LINK, notifyEmails: ['a@exemplo.org'] }, batch: BATCH });
  assert.deepEqual(await vazio.svc.finish('igreja', 'tok', { batchToken: vazio.token }), { received: 0 });
  assert.deepEqual([vazio.calls.batchDelete[0].where, vazio.calls.sent.length], [{ id: 'b1', tenantId: 't1' }, 0]);
  const revogado = make({ link: { ...LINK, revokedAt: new Date() }, batch: BATCH });
  await assert.rejects(() => revogado.svc.finish('igreja', 'tok', { batchToken: revogado.token }), GoneException);
});
test('concluir com um arquivo que terminou no mesmo instante: o 409 do cancelamento não derruba', async () => {
  const { svc, token, uploads, assets } = make({ link: LINK, batch: BATCH, assets: [{ id: 'a1', status: 'UPLOADING' }] });
  uploads.cancel = async () => {
    assets[0].status = 'PROCESSING';
    throw new ConflictException('Este envio já foi concluído.');
  };
  assert.deepEqual(await svc.finish('igreja', 'tok', { batchToken: token }), { received: 1 });
});
test('rotina: fecha só o lote parado há mais de 2 horas e sem envio em andamento, mesmo de link revogado', async () => {
  const now = new Date('2027-01-10T15:00:00Z'), h = (n: number) => new Date(now.getTime() - n * 3_600_000);
  const casos: [string, object[], Date, number][] = [
    ['parado', [{ id: 'a1', status: 'IN_REVIEW', updatedAt: h(2.1) }], h(3), 1],
    ['atividade recente', [{ id: 'a1', status: 'IN_REVIEW', updatedAt: h(1) }], h(3), 0],
    ['envio em andamento', [{ id: 'a1', status: 'UPLOADING', updatedAt: h(3) }], h(4), 0],
    ['lote novo', [], h(1), 0],
    ['vazio e velho', [], h(3), 1],
  ];
  for (const [nome, assets, createdAt, fechados] of casos) {
    const { svc, calls } = make({ link: { ...LINK, revokedAt: h(1), notifyEmails: ['a@exemplo.org'] }, batch: { ...BATCH, createdAt }, assets });
    assert.equal(await svc.closeIdleBatches(now), fechados, nome);
    assert.equal(calls.sent.length, nome === 'parado' ? 1 : 0, nome);
  }
});
test('rotina registrada a cada 15 minutos', () => {
  const registry = new MediaRoutineRegistry();
  new UploadBatchesRoutine(registry, make().svc).onModuleInit();
  assert.deepEqual(registry.list().map((r) => [r.name, r.everyMinutes]), [['upload-batches.close-idle', 15]]);
});
