import assert from 'node:assert/strict';
import { ALBUM_TX } from '../photos.constants';
import { JOB_CANCEL_PHOTO_CHARGE, JOB_DROP_PHOTO_ZIP, JOB_PHOTO_NOTICE } from './photo-offer.constants';
import { bornYearsAgo, dbTest, offerChurch, offerWorld } from './testing';

const setup = async (album = {}) => {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const a = await ch.album(album);
  return { w, ch, albumId: a.id, t: ch.tenantId, sync: () => w.packages.syncAlbum(ch.tenantId, a.id) };
};

dbTest('syncAlbum cria um pacote por pessoa com foto confirmada na oferta e um aviso por pacote; repetir não duplica', async () => {
  const { w, ch, albumId, t, sync } = await setup();
  const [a, b, pend, out] = [await ch.person(), await ch.person(), await ch.person(), await ch.person()];
  const p1 = await ch.photo(albumId);
  const pOut = await ch.photo(albumId, { excluded: true, excludeReason: 'QUALITY' });
  await ch.link(albumId, p1, a);
  await ch.link(albumId, p1, b);
  await ch.link(albumId, p1, pend, 'PENDING');
  await ch.link(albumId, pOut, out);
  assert.deepEqual(await sync(), { created: 2, itemsAdded: 0 });
  assert.deepEqual(await sync(), { created: 0, itemsAdded: 0 });
  const rows = await w.prisma.mediaPhotoPackage.findMany({ where: { tenantId: t } });
  assert.deepEqual(rows.map((r) => [r.memberId, r.status]).sort(), [[a, 'OFFERED'], [b, 'OFFERED']].sort());
  const jobs = await ch.jobs(JOB_PHOTO_NOTICE);
  assert.deepEqual(jobs.map((j) => j.payload.kind), ['OFFER', 'OFFER']);
  assert.ok(jobs[1].runAfter > jobs[0].runAfter, 'um aviso por segundo');
});

dbTest('duas sincronizações ao mesmo tempo criam um pacote e um aviso', async () => {
  const { w, ch, albumId, t, sync } = await setup();
  await ch.link(albumId, await ch.photo(albumId), await ch.person());
  await Promise.all([sync(), sync(), sync()]);
  assert.equal(await w.prisma.mediaPhotoPackage.count({ where: { tenantId: t } }), 1);
  assert.equal((await ch.jobs(JOB_PHOTO_NOTICE)).length, 1);
});

dbTest('álbum não publicado, menor de 18 e ficha arquivada não geram pacote', async () => {
  const ready = await setup({ status: 'READY' });
  await ready.ch.link(ready.albumId, await ready.ch.photo(ready.albumId), await ready.ch.person());
  assert.deepEqual(await ready.sync(), { created: 0, itemsAdded: 0 });
  const { ch, albumId, sync } = await setup();
  const p = await ch.photo(albumId);
  await ch.link(albumId, p, await ch.person({ birthDate: bornYearsAgo(12) }));
  await ch.link(albumId, p, await ch.person({ archivedAt: new Date() }));
  assert.deepEqual(await sync(), { created: 0, itemsAdded: 0 });
});

dbTest('pacote liberado ganha como item a foto confirmada depois, e o arquivo único antigo é descartado', async () => {
  const { w, ch, albumId, t, sync } = await setup();
  const m = await ch.person();
  await ch.link(albumId, await ch.photo(albumId), m);
  await sync();
  const { id } = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { tenantId: t } });
  await w.prisma.$transaction((tx) => w.packages.release(tx, id, { reason: 'PAID' }), ALBUM_TX);
  await w.prisma.mediaPhotoPackage.update({ where: { id }, data: { zipKey: `tenants/${t}/media/zip/a.zip`, zipBuiltAt: new Date() } });
  await ch.link(albumId, await ch.photo(albumId), m);
  assert.deepEqual(await sync(), { created: 0, itemsAdded: 1 });
  const pkg = await w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { id }, include: { items: true } });
  assert.deepEqual([pkg.items.length, pkg.zipKey, pkg.zipBuiltAt], [2, null, null]);
  assert.deepEqual((await ch.jobs(JOB_DROP_PHOTO_ZIP)).map((j) => j.payload), [{ key: `tenants/${t}/media/zip/a.zip` }]);
});

dbTest('álbum sem custo: o pacote já nasce liberado, com itens e aviso de liberação', async () => {
  const { w, ch, albumId, t, sync } = await setup({ freeRelease: true });
  await ch.link(albumId, await ch.photo(albumId), await ch.person());
  assert.deepEqual(await sync(), { created: 1, itemsAdded: 0 });
  const pkg = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { tenantId: t }, include: { items: true } });
  assert.deepEqual([pkg.status, pkg.releaseReason, pkg.items.length], ['RELEASED', 'FREE_ALBUM', 1]);
  assert.deepEqual((await ch.jobs(JOB_PHOTO_NOTICE)).map((j) => j.payload.kind), ['RELEASED']);
});

dbTest('release grava os itens e 12 meses de prazo, cancela o pedido pendente e audita; repetido, não faz nada', async () => {
  const { w, ch, albumId, t, sync } = await setup();
  await ch.link(albumId, await ch.photo(albumId), await ch.person());
  await sync();
  const { id } = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { tenantId: t } });
  const order = (key: string, pay: string) =>
    w.prisma.mediaPhotoOrder.create({ data: { tenantId: t, packageId: id, amountCents: 2000, idempotencyKey: key, asaasPaymentId: pay } });
  const [paid, other] = [await order('chave-0001', 'pay_1'), await order('chave-0002', 'pay_2')];
  const run = () =>
    w.prisma.$transaction((tx) => w.packages.release(tx, id, { reason: 'COURTESY', by: { id: ch.userId, name: 'Bia' }, note: 'Família', keepOrderId: paid.id }), ALBUM_TX);
  assert.deepEqual(await run(), { released: true, items: 1 });
  assert.deepEqual(await run(), { released: false, items: 0 });
  const pkg = await w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([pkg.status, pkg.releaseReason, pkg.releasedByName, pkg.releaseNote], ['RELEASED', 'COURTESY', 'Bia', 'Família']);
  const months = (pkg.downloadUntil!.getUTCFullYear() - pkg.releasedAt!.getUTCFullYear()) * 12 + pkg.downloadUntil!.getUTCMonth() - pkg.releasedAt!.getUTCMonth();
  assert.equal(months, 12);
  const status = async (oid: string) => (await w.prisma.mediaPhotoOrder.findUniqueOrThrow({ where: { id: oid } })).status;
  assert.deepEqual([await status(paid.id), await status(other.id)], ['PENDING', 'CANCELED']);
  assert.deepEqual((await ch.jobs(JOB_CANCEL_PHOTO_CHARGE)).map((j) => j.payload), [{ asaasPaymentId: 'pay_2' }]);
  assert.equal(await w.prisma.auditLog.count({ where: { tenantId: t, entityType: 'MediaPhotoPackage', action: 'RELEASE' } }), 1);
  assert.equal(await w.prisma.auditLog.count({ where: { tenantId: t, entityType: 'MediaPhotoOrder', action: 'CANCEL' } }), 1);
});

dbTest('a cobrança de pedido cancelado é apagada no Asaas; a de pedido pago, nunca', async () => {
  const { w, ch, albumId, t, sync } = await setup();
  await ch.link(albumId, await ch.photo(albumId), await ch.person());
  await sync();
  const { id } = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { tenantId: t } });
  await w.prisma.mediaPhotoOrder.create({ data: { tenantId: t, packageId: id, amountCents: 500, idempotencyKey: 'chave-0001', asaasPaymentId: 'pay_x', status: 'CANCELED' } });
  await w.prisma.mediaPhotoOrder.create({ data: { tenantId: t, packageId: id, amountCents: 500, idempotencyKey: 'chave-0002', asaasPaymentId: 'pay_y', status: 'CONFIRMED' } });
  await w.packages.cancelCharge(t, 'pay_x');
  await w.packages.cancelCharge(t, 'pay_y');
  assert.deepEqual(w.asaas.named('deletePayment').map((a) => a.paymentId), ['pay_x']);
});

dbTest('sem fotos depois da revogação: pacote oferecido some; com pedido, vira EXPIRED e o pedido é cancelado; liberado fica', async () => {
  const { w, ch, albumId, t, sync } = await setup();
  const [empty, ordered, released] = [await ch.person(), await ch.person(), await ch.person()];
  const p = await ch.photo(albumId);
  for (const m of [empty, ordered, released]) await ch.link(albumId, p, m);
  await sync();
  const pkgOf = (memberId: string) => w.prisma.mediaPhotoPackage.findFirst({ where: { memberId }, include: { items: true, orders: true } });
  const withOrder = (await pkgOf(ordered))!;
  await w.prisma.mediaPhotoOrder.create({ data: { tenantId: t, packageId: withOrder.id, amountCents: 500, idempotencyKey: 'chave-0001', asaasPaymentId: 'pay_1' } });
  await w.prisma.$transaction(async (tx) => w.packages.release(tx, (await pkgOf(released))!.id, { reason: 'PAID' }), ALBUM_TX);
  await w.prisma.mediaPersonMatch.deleteMany({ where: { tenantId: t } });
  for (const m of [empty, ordered, released]) await w.packages.pruneEmptyForMember(t, m);
  assert.equal(await pkgOf(empty), null);
  const o = (await pkgOf(ordered))!;
  assert.deepEqual([o.status, o.orders[0].status], ['EXPIRED', 'CANCELED']);
  const r = (await pkgOf(released))!;
  assert.deepEqual([r.status, r.items.length], ['RELEASED', 1]);
  // Marcada de novo à mão num álbum ainda publicado, a pessoa volta a ter a oferta.
  await ch.link(albumId, p, ordered);
  assert.deepEqual(await sync(), { created: 1, itemsAdded: 0 });
  assert.equal((await pkgOf(ordered))!.status, 'OFFERED');
});
