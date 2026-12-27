import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CreateBatchDto } from './upload-links.dto';
import type { PublicUploadService } from './public-upload.service';
import { BATCH, LINK, type Opts, make, messages } from './testing';

type Svc = PublicUploadService;
const JPG = { fileName: 'IMG_0001.jpg', contentType: 'image/jpeg', sizeBytes: 5_000_000 }, REVOGADO = { ...LINK, revokedAt: new Date() }, VENCIDO = { ...LINK, expiresAt: new Date(Date.now() - 1000) };
const is429 = (e: unknown) => e instanceof HttpException && e.getStatus() === 429 && e.message === 'Estamos com muitos envios aguardando. Tente mais tarde.';
const abrir = (s: Svc, t: string, extra = {}) => s.openUpload('igreja', 'tok', { batchToken: t, ...JPG, ...extra });
const recusas: [string, Opts, (s: Svc, t: string) => Promise<unknown>, unknown][] = [
  ['token de link desconhecido: 404', { link: null }, (s) => s.page('igreja', 'x'), NotFoundException],
  ['link revogado, com lote em andamento: 410', { link: REVOGADO, batch: BATCH }, abrir, GoneException],
  ['link vencido, ao concluir um arquivo: 410', { link: VENCIDO, batch: BATCH, assets: [{ id: 'a1' }] }, (s, t) => s.complete('igreja', 'tok', 'a1', { batchToken: t }), GoneException],
  ['PDF: 422', { link: LINK, batch: BATCH }, (s, t) => abrir(s, t, { contentType: 'application/pdf' }), UnprocessableEntityException],
  ['máximo por pessoa, falha também conta: 422', { link: LINK, batch: BATCH, assets: [{ id: 'a1', status: 'IN_REVIEW' }, { id: 'a2', status: 'FAILED' }] }, abrir, UnprocessableEntityException],
  ['20 GB por lote: 422', { link: { ...LINK, maxFilesPerSender: 500 }, batch: BATCH, assets: [{ id: 'a1', sizeBytes: 21_474_836_480n - 10n }] }, abrir, UnprocessableEntityException],
  ['lote já concluído: 409', { link: LINK, batch: { ...BATCH, finishedAt: new Date() } }, abrir, ConflictException],
  ['fila cheia ao abrir envio: 429', { link: LINK, batch: BATCH, inReview: 3001 }, abrir, is429],
  ['fila cheia ao criar lote: 429', { link: LINK, inReview: 3001 }, (s) => s.createBatch('igreja', 'tok', { name: 'Paula', accepted: true }), is429],
  ['arquivo de outro lote em parts: 404', { link: LINK, batch: BATCH }, (s, t) => s.parts('igreja', 'tok', 'a9', { batchToken: t, numbers: [1] }), NotFoundException],
  ['arquivo de outro lote em complete: 404', { link: LINK, batch: BATCH }, (s, t) => s.complete('igreja', 'tok', 'a9', { batchToken: t }), NotFoundException],
  ['arquivo de outro lote em poster: 404', { link: LINK, batch: BATCH }, (s, t) => s.poster('igreja', 'tok', 'a9', t, {} as never), NotFoundException],
  ['arquivo de outro lote em cancel: 404', { link: LINK, batch: BATCH }, (s, t) => s.cancel('igreja', 'tok', 'a9', { batchToken: t }), NotFoundException],
];
for (const [nome, opts, chamar, erro] of recusas) test(`recusa, sem gravar e sem chamar o MediaUploadService — ${nome}`, async () => {
  const { svc, calls, token } = make(opts);
  await assert.rejects(() => chamar(svc, token), erro as never);
  assert.equal(calls.upload.length + calls.batchCreate.length, 0);
});
test('3.000 em moderação ainda passa; página e situação devolvem só os campos da especificação; o link é procurado na igreja do slug', async () => {
  const { svc, calls, token } = make({ link: LINK, batch: BATCH, inReview: 3000, assets: [{ id: 'a1', status: 'IN_REVIEW', processingError: null, thumbKey: 'tenants/t1/media/thumb/x.webp' }] });
  await abrir(svc, token);
  const page = await svc.page('igreja', 'tok');
  assert.deepEqual(Object.keys(page).sort(), ['acceptVideo', 'church', 'consentText', 'expiresAt', 'limits', 'maxFiles', 'message', 'title']);
  assert.deepEqual([page.limits, page.maxFiles, calls.linkWhere], [{ imageBytes: 67_108_864, videoBytes: 2_147_483_648 }, 2, { token: 'tok', tenantId: 't1' }]);
  assert.deepEqual((await svc.status('igreja', 'tok', { batchToken: token })).files[0], { assetId: 'a1', status: 'IN_REVIEW', processingError: null });
});
test('sem o aceite a API recusa (400), mesmo chamada direto', async () => {
  for (const accepted of [false, 'false', 'true', 0, 1, null, undefined]) assert.ok(await messages(CreateBatchDto, { name: 'Paula', accepted }), String(accepted));
  assert.ok(await messages(CreateBatchDto, { name: '   ', accepted: true }));
  assert.equal(await messages(CreateBatchDto, { name: 'Paula', accepted: true, website: '' }), null);
});
test('o lote guarda o texto do aceite como estava no link; campo-armadilha responde igual e não grava', async () => {
  const ok = make({ link: LINK }), res = await ok.svc.createBatch('igreja', 'tok', { name: 'Paula Ribeiro', accepted: true }), data = ok.calls.batchCreate[0].data;
  assert.deepEqual([data.consentText, data.senderName, data.uploadLinkId, data.consentAt instanceof Date, res.remaining], ['Texto v1', 'Paula Ribeiro', 'l1', true, 2]);
  const bot = make({ link: LINK }), fake = await bot.svc.createBatch('igreja', 'tok', { name: 'Bot', accepted: true, website: 'http://spam.exemplo' });
  assert.deepEqual([typeof fake.batchToken, fake.remaining, bot.calls.batchCreate.length], ['string', 2, 0]);
});
test('contexto do envio: no acervo, sem marca d\'água, origem do link, crédito = nome informado, sem o contato', async () => {
  const { svc, calls, token } = make({ link: LINK, batch: BATCH });
  await abrir(svc, token);
  const ctx = calls.upload[0].ctx, texto = JSON.stringify(ctx); // com os campos anotados na Task 0, conferir também igreja 't1', coleção 'c1', link 'l1', lote 'b1'
  assert.deepEqual([ctx.inLibrary, ctx.watermark, /UPLOAD_LINK/.test(texto), /Paula Ribeiro/.test(texto), /90000/.test(texto)], [true, false, true, true, false]);
});
test('miniatura só enquanto o arquivo não foi moderado; token de outro link não abre envio', async () => {
  const video = (status: string) => make({ link: LINK, batch: BATCH, assets: [{ id: 'a1', status }] });
  const aberto = video('PROCESSING');
  await aberto.svc.poster('igreja', 'tok', 'a1', aberto.token, {} as never);
  assert.equal(aberto.calls.upload.length, 1);
  for (const status of ['IN_REVIEW', 'ACTIVE', 'REJECTED', 'FAILED']) {
    const fechado = video(status);
    await assert.rejects(() => fechado.svc.poster('igreja', 'tok', 'a1', fechado.token, {} as never), ConflictException, status);
    assert.equal(fechado.calls.upload.length, 0);
  }
  const outro = make({ link: { ...LINK, id: 'l2' }, batch: BATCH });
  await assert.rejects(() => abrir(outro.svc, outro.token), ForbiddenException);
});
test('arquivo de briefing com o mesmo lote não é arquivo do link; tamanho preso na URL', async () => {
  const { svc, token } = make({ link: LINK, batch: BATCH, assets: [{ id: 'a1', source: 'REQUEST' }] });
  await assert.rejects(() => svc.complete('igreja', 'tok', 'a1', { batchToken: token }), NotFoundException);
  const ok = make({ link: LINK, batch: BATCH });
  await abrir(ok.svc, ok.token);
  assert.deepEqual([ok.calls.upload[0].ctx.exactSize, ok.calls.upload[0].ctx.limits.accept], [true, ['jpg', 'png', 'webp']]);
});
