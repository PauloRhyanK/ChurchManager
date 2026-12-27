import assert from 'node:assert/strict';
import { ALBUM_TX } from '../photos.constants';
import { dbTest, hoursAgo, offerChurch, offerWorld } from './testing';

type OrderData = Record<string, unknown>;
const setup = async (order: OrderData = {}, txStatus = 'CONFIRMED') => {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const t = ch.tenantId;
  const { id: albumId } = await ch.album();
  const memberId = await ch.person();
  await ch.link(albumId, await ch.photo(albumId), memberId);
  await w.packages.syncAlbum(t, albumId);
  const pkg = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { memberId } });
  await w.prisma.mediaJob.deleteMany({ where: { tenantId: t } });
  let n = 0;
  const addOrder = async (data: OrderData, status: string) => {
    n += 1;
    const asaasPaymentId = `pay_${t.slice(0, 8)}_${n}`;
    const o = await w.prisma.mediaPhotoOrder.create({
      data: { tenantId: t, packageId: pkg.id, amountCents: 2000, idempotencyKey: `chave-000${n}`, asaasPaymentId, ...data } as never,
    });
    const tx = await w.prisma.financialTransaction.create({
      data: { tenantId: t, asaasPaymentId, type: 'MEDIA_PHOTO_PACKAGE', amountCents: 2000, status, billingType: 'PIX', rawPayloadRef: { orderId: o.id } },
    });
    await w.prisma.mediaPhotoOrder.update({ where: { id: o.id }, data: { transactionId: tx.id } });
    return { id: o.id, asaasPaymentId };
  };
  const first = await addOrder(order, txStatus);
  return {
    w, ch, t, albumId, memberId, pkgId: pkg.id, addOrder, ...first,
    confirm: (p = first.asaasPaymentId) => w.orders.afterPaymentConfirmed(t, p),
    order: (id = first.id) => w.prisma.mediaPhotoOrder.findUniqueOrThrow({ where: { id } }),
    pkg: () => w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { id: pkg.id }, include: { items: true } }),
    notices: async () => (await ch.jobs('SEND_PHOTO_NOTICE')).map((j) => j.payload),
  };
};

dbTest('a confirmação libera o pacote uma vez só, mesmo repetida e ao mesmo tempo', async () => {
  const s = await setup();
  await Promise.all([s.confirm(), s.confirm()]);
  await s.confirm();
  const [o, p] = [await s.order(), await s.pkg()];
  assert.deepEqual([o.status, o.duplicate, p.status, p.releaseReason, p.items.length], ['CONFIRMED', false, 'RELEASED', 'PAID', 1]);
  assert.ok(o.confirmedAt);
  assert.deepEqual(await s.notices(), [{ kind: 'RELEASED', packageId: s.pkgId }]);
  assert.equal(await s.w.prisma.auditLog.count({ where: { tenantId: s.t, entityType: 'MediaPhotoOrder', action: 'CONFIRM' } }), 1);
});

dbTest('pedido expirado ou cancelado que foi pago também libera; sem transação CONFIRMED (estorno já aplicado), não', async () => {
  for (const status of ['EXPIRED', 'CANCELED']) {
    const s = await setup({ status });
    await s.confirm();
    assert.deepEqual([(await s.order()).status, (await s.pkg()).status], ['CONFIRMED', 'RELEASED'], status);
  }
  const r = await setup({}, 'REFUNDED');
  await r.confirm();
  assert.deepEqual([(await r.order()).status, (await r.pkg()).status], ['PENDING', 'OFFERED']);
});

dbTest('pago com o pacote já liberado: o pedido fica duplicate e a coordenação é avisada', async () => {
  const s = await setup();
  await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, s.pkgId, { reason: 'COURTESY' }), ALBUM_TX);
  await s.confirm();
  assert.deepEqual([(await s.order()).status, (await s.order()).duplicate, (await s.pkg()).releaseReason], ['CONFIRMED', true, 'COURTESY']);
  assert.deepEqual((await s.notices()).at(-1), { kind: 'PAYMENT_TO_REFUND', orderId: s.id, why: 'DUPLICATE' });
});

dbTest('pago sem nenhuma foto para entregar: fica pago, sem aviso de liberação, e a coordenação é avisada', async () => {
  const s = await setup();
  await s.w.prisma.mediaPersonMatch.deleteMany({ where: { tenantId: s.t } });
  await s.confirm();
  assert.equal((await s.order()).status, 'CONFIRMED');
  assert.deepEqual(await s.notices(), [{ kind: 'PAYMENT_TO_REFUND', orderId: s.id, why: 'NO_PHOTOS' }]);
});

dbTest('falha ao liberar não lança nem deixa o pedido confirmado; a rotina repara', async () => {
  const s = await setup();
  const release = s.w.packages.release.bind(s.w.packages);
  s.w.packages.release = async () => {
    throw new Error('banco fora do ar');
  };
  await s.confirm();
  assert.deepEqual([(await s.order()).status, (await s.pkg()).status], ['PENDING', 'OFFERED']);
  s.w.packages.release = release;
  assert.ok((await s.w.orders.expireAndRepair()).repaired >= 1);
  assert.deepEqual([(await s.order()).status, (await s.pkg()).status], ['CONFIRMED', 'RELEASED']);
});

dbTest('rotina: pendente há mais de 24 h expira e a cobrança vai para a fila de apagar; recente fica; vencido mas pago libera', async () => {
  const s = await setup({ createdAt: hoursAgo(25) }, 'PENDING');
  const fresh = await s.addOrder({ createdAt: hoursAgo(1) }, 'PENDING');
  await s.w.orders.expireAndRepair();
  assert.deepEqual([(await s.order()).status, (await s.order(fresh.id)).status], ['EXPIRED', 'PENDING']);
  assert.deepEqual((await s.ch.jobs('CANCEL_PHOTO_CHARGE')).map((j) => j.payload.asaasPaymentId), [s.asaasPaymentId]);
  const paid = await setup({ createdAt: hoursAgo(30) });
  await paid.w.orders.expireAndRepair();
  assert.deepEqual([(await paid.order()).status, (await paid.pkg()).status], ['CONFIRMED', 'RELEASED']);
});
