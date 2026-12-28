import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import { ALBUM_TX } from '../photos.constants';
import { bornYearsAgo, dbTest, hoursAgo, offerChurch, offerWorld, readyIdentity } from './testing';

const CPF = '52998224725';
const CPF2 = '11144477735';
const dto = (over = {}) => ({ amountCents: 2000, idempotencyKey: 'tentativa-0001', ...over });
const refused = (status: number, code?: string) => (e: HttpException) => {
  assert.equal(e.getStatus?.(), status, String(e));
  if (code) assert.equal((e.getResponse() as { code: string }).code, code);
  return true;
};

const setup = async (person: Record<string, unknown> = { cpf: CPF }, album = {}) => {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const t = ch.tenantId;
  const { id: albumId } = await ch.album();
  const memberId = await ch.person({ email: 'ana@exemplo.test', ...person });
  await ch.link(albumId, await ch.photo(albumId), memberId);
  await w.packages.syncAlbum(t, albumId);
  await w.prisma.mediaAlbum.update({ where: { id: albumId }, data: album });
  const pkg = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { memberId } });
  const create = async (over = {}) => w.orders.create(await readyIdentity(w, t, memberId), albumId, dto(over));
  const orders = () => w.prisma.mediaPhotoOrder.findMany({ where: { tenantId: t }, orderBy: { createdAt: 'asc' } });
  const payer = (cpf = CPF) => w.prisma.financialPayerProfile.findUnique({ where: { tenantId_cpf: { tenantId: t, cpf } } });
  return { w, ch, t, albumId, memberId, pkg, create, orders, payer };
};

dbTest('valor fora da faixa ou quebrado: 422, sem chamar o Asaas nem gravar pedido', async () => {
  const s = await setup();
  for (const amountCents of [499, 15001, 550, 0, -2000]) await assert.rejects(s.create({ amountCents }), refused(422, 'AMOUNT_OUT_OF_RANGE'));
  assert.deepEqual([s.w.asaas.calls.length, (await s.orders()).length], [0, 0]);
});

dbTest('cobrança PIX no valor escolhido, com descrição, referência, registro e pagador ligado à ficha', async () => {
  const s = await setup();
  const out = await s.create();
  const [pay] = s.w.asaas.named('createPayment');
  assert.deepEqual([pay.billingType, pay.value, pay.description, pay.externalReference], ['PIX', 20, 'Fotos · Culto de domingo', `cm|media-photo|v1|${s.ch.slug}|${out.orderId}`]);
  const [o] = await s.orders();
  const tx = await s.w.prisma.financialTransaction.findUniqueOrThrow({ where: { id: o.transactionId! } });
  assert.deepEqual([tx.type, tx.status, tx.amountCents, tx.asaasPaymentId], ['MEDIA_PHOTO_PACKAGE', 'PENDING', 2000, o.asaasPaymentId]);
  assert.deepEqual(tx.rawPayloadRef, { albumId: s.albumId, packageId: s.pkg.id, orderId: out.orderId });
  assert.deepEqual([out.status, out.amountCents, out.pix?.payload, out.pix?.expirationDate], ['PENDING', 2000, `pix-${o.asaasPaymentId}`, '2100-01-01T02:59:59.000Z']);
  assert.equal(Buffer.from(out.pix!.encodedImage, 'base64').subarray(1, 4).toString(), 'PNG');
  const payer = await s.payer();
  assert.deepEqual([payer?.memberId, payer?.name, payer?.email], [s.memberId, 'Ana Souza', 'ana@exemplo.test']);
  assert.deepEqual((await s.w.orders.pendingView(s.pkg.id))?.pix, out.pix);
});

dbTest('sem o código na criação da cobrança, ele vem de getPixQrCode', async () => {
  const s = await setup();
  s.w.asaas.pixInCreate = false;
  assert.match((await s.create()).pix!.payload, /^pix-pay_/);
  assert.equal(s.w.asaas.named('getPixQrCode').length, 1);
});

dbTest('CPF: falta 422, inválido 422; digitado serve só à cobrança e não liga o pagador à ficha', async () => {
  const s = await setup({ cpf: null });
  await assert.rejects(s.create(), refused(422, 'CPF_REQUIRED'));
  await assert.rejects(s.create({ cpf: '111.111.111-11' }), refused(422, 'CPF_INVALID'));
  await s.create({ cpf: '529.982.247-25' });
  assert.equal((await s.payer())?.memberId, null, 'quem digita um CPF não prova que é o dono dele');
  assert.equal((await s.w.prisma.member.findUniqueOrThrow({ where: { id: s.memberId } })).cpf, null);
});

dbTest('ficha com CPF ignora o CPF digitado; pagador que já existe não tem nome nem e-mail trocados', async () => {
  const s = await setup();
  await s.w.prisma.financialPayerProfile.create({ data: { tenantId: s.t, cpf: CPF, name: 'A. Souza', email: 'antigo@exemplo.test', asaasCustomerId: 'cus_1' } });
  await s.create({ cpf: CPF2 });
  const p = await s.payer();
  assert.deepEqual([p?.name, p?.email, p?.memberId], ['A. Souza', 'antigo@exemplo.test', s.memberId]);
  assert.equal(await s.payer(CPF2), null);
  assert.deepEqual([s.w.asaas.named('createCustomer').length, s.w.asaas.named('createPayment')[0].customerId], [0, 'cus_1']);
});

dbTest('mesma chave ou mesmo valor devolve o pedido pendente; outro valor apaga a cobrança anterior antes de cancelar', async () => {
  const s = await setup();
  const first = await s.create();
  assert.equal((await s.create()).orderId, first.orderId);
  assert.equal((await s.create({ idempotencyKey: 'tentativa-0002' })).orderId, first.orderId);
  assert.equal(s.w.asaas.named('createPayment').length, 1);
  const oldPayment = (await s.orders())[0].asaasPaymentId;
  s.w.asaas.fail.set('deletePayment', 1);
  await assert.rejects(s.create({ amountCents: 5000, idempotencyKey: 'tentativa-0003' }), refused(503, 'PAYMENT_UNAVAILABLE'));
  assert.deepEqual((await s.orders()).map((o) => o.status), ['PENDING'], 'o Asaas recusou apagar: nada muda');
  const other = await s.create({ amountCents: 5000, idempotencyKey: 'tentativa-0003' });
  assert.notEqual(other.orderId, first.orderId);
  assert.equal(s.w.asaas.named('deletePayment').at(-1)?.paymentId, oldPayment);
  assert.deepEqual((await s.orders()).map((o) => [o.amountCents, o.status]), [[2000, 'CANCELED'], [5000, 'PENDING']]);
});

dbTest('a mesma chave com outro valor é recusada, em vez de mostrar o PIX do valor antigo', async () => {
  const s = await setup();
  await s.create();
  await assert.rejects(s.create({ amountCents: 5000 }), refused(409, 'IDEMPOTENCY_KEY_REUSED'));
  assert.deepEqual((await s.orders()).map((o) => [o.amountCents, o.status]), [[2000, 'PENDING']]);
});

dbTest('PIX vencido não é mostrado de novo nem reaproveitado', async () => {
  const s = await setup();
  const { orderId } = await s.create();
  await s.w.prisma.mediaPhotoOrder.update({ where: { id: orderId }, data: { pixExpiresAt: hoursAgo(1) } });
  assert.equal(await s.w.orders.pendingView(s.pkg.id), null);
  assert.notEqual((await s.create({ idempotencyKey: 'tentativa-0002' })).orderId, orderId);
  assert.deepEqual((await s.orders()).map((o) => o.status), ['CANCELED', 'PENDING']);
});

dbTest('a mesma chave em outro álbum é recusada', async () => {
  const s = await setup();
  await s.create();
  const { id } = await s.ch.album();
  await s.ch.link(id, await s.ch.photo(id), s.memberId);
  await s.w.packages.syncAlbum(s.t, id);
  await assert.rejects(s.w.orders.create(await readyIdentity(s.w, s.t, s.memberId), id, dto()), refused(409, 'IDEMPOTENCY_KEY_REUSED'));
});

dbTest('igreja sem chave do Asaas: 503 e nada gravado', async () => {
  const s = await setup();
  await s.w.prisma.tenant.update({ where: { id: s.t }, data: { asaasApiKey: null } });
  await assert.rejects(s.create(), refused(503, 'PAYMENT_UNAVAILABLE'));
  assert.deepEqual([(await s.orders()).length, await s.payer()], [0, null]);
});

dbTest('Asaas fora do ar: pedido CANCELED, 503, nenhuma cobrança solta, e a tentativa seguinte funciona', async () => {
  for (const step of ['createCustomer', 'createPayment', 'getPixQrCode']) {
    const s = await setup();
    s.w.asaas.pixInCreate = false;
    s.w.asaas.fail.set(step, 1);
    await assert.rejects(s.create(), refused(503, 'PAYMENT_UNAVAILABLE'));
    assert.deepEqual((await s.orders()).map((o) => o.status), ['CANCELED'], step);
    assert.equal(s.w.asaas.named('deletePayment').length, step === 'getPixQrCode' ? 1 : 0, step);
    assert.equal((await s.create({ idempotencyKey: 'tentativa-0002' })).status, 'PENDING');
  }
});

dbTest('pedido que ficou pela metade: a mesma chave responde 409 e uma nova o substitui', async () => {
  const s = await setup();
  await s.w.prisma.mediaPhotoOrder.create({ data: { tenantId: s.t, packageId: s.pkg.id, amountCents: 2000, idempotencyKey: 'tentativa-0001' } });
  await assert.rejects(s.create(), refused(409, 'ORDER_INCOMPLETE'));
  await s.create({ idempotencyKey: 'tentativa-0002' });
  assert.deepEqual((await s.orders()).map((o) => o.status), ['CANCELED', 'PENDING']);
});

dbTest('dois pedidos ao mesmo tempo: só um fica pendente, e a cobrança do outro é apagada', async () => {
  const s = await setup();
  await Promise.allSettled([s.create(), s.create({ idempotencyKey: 'tentativa-0002' }), s.create({ idempotencyKey: 'tentativa-0003', amountCents: 5000 })]);
  const rows = await s.orders();
  assert.equal(rows.filter((o) => o.status === 'PENDING').length, 1);
  const deleted = s.w.asaas.named('deletePayment').length + (await s.ch.jobs('CANCEL_PHOTO_CHARGE')).length;
  assert.equal(s.w.asaas.named('createPayment').length - deleted, 1);
});

dbTest('cortesia dada enquanto a cobrança era criada: a cobrança é apagada e a resposta é 409', async () => {
  const s = await setup();
  const original = s.w.asaas.createPayment.bind(s.w.asaas);
  s.w.asaas.createPayment = async (arg) => {
    const out = await original(arg);
    await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, s.pkg.id, { reason: 'COURTESY' }), ALBUM_TX);
    return out;
  };
  await assert.rejects(s.create(), refused(409, 'PACKAGE_RELEASED'));
  assert.equal(s.w.asaas.named('deletePayment').length, 1);
  assert.equal(await s.w.prisma.financialTransaction.count({ where: { tenantId: s.t } }), 0);
});

dbTest('pacote liberado e álbum fora do ar: 409; sem pacote ou sem foto: 404', async () => {
  const closed = await setup({ cpf: CPF }, { status: 'CLOSED' });
  await assert.rejects(closed.create(), refused(409, 'ALBUM_NOT_PUBLISHED'));
  const s = await setup();
  const stranger = await s.ch.person();
  await assert.rejects(s.w.orders.create(await readyIdentity(s.w, s.t, stranger), s.albumId, dto()), refused(404));
  await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, s.pkg.id, { reason: 'COURTESY' }), ALBUM_TX);
  await assert.rejects(s.create(), refused(409, 'PACKAGE_RELEASED'));
  const empty = await setup();
  await empty.w.prisma.mediaPersonMatch.deleteMany({ where: { tenantId: empty.t } });
  await assert.rejects(empty.create(), refused(404));
});

dbTest('getStatus só responde o pedido da própria pessoa, na própria igreja', async () => {
  const s = await setup();
  const { orderId } = await s.create();
  assert.deepEqual(await s.w.orders.getStatus(await readyIdentity(s.w, s.t, s.memberId), orderId), { status: 'PENDING', confirmedAt: null });
  const other = await readyIdentity(s.w, s.t, await s.ch.person());
  await assert.rejects(s.w.orders.getStatus(other, orderId), refused(404));
  const elsewhere = await offerChurch(s.w);
  const foreign = await readyIdentity(s.w, elsewhere.tenantId, await elsewhere.person());
  await assert.rejects(s.w.orders.getStatus(foreign, orderId), refused(404));
});

dbTest('pedido pendente com mais de 24 horas não é reaproveitado', async () => {
  const s = await setup();
  const { orderId } = await s.create();
  await s.w.prisma.mediaPhotoOrder.update({ where: { id: orderId }, data: { createdAt: hoursAgo(25) } });
  assert.notEqual((await s.create({ idempotencyKey: 'tentativa-0002' })).orderId, orderId);
});

dbTest('ficha que passou a ser de menor de 18: 403, sem cobrança', async () => {
  const s = await setup();
  await s.w.prisma.member.update({ where: { id: s.memberId }, data: { birthDate: bornYearsAgo(15) } });
  await assert.rejects(s.create(), refused(403, 'MINOR'));
  assert.deepEqual([s.w.asaas.calls.length, (await s.orders()).length], [0, 0]);
});
