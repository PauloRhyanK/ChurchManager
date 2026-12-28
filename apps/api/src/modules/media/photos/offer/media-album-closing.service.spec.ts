import assert from 'node:assert/strict';
import { AlbumLifecycleService } from '../album-lifecycle.service';
import { ALBUM_TX, JOB_CLOSE_ALBUM } from '../photos.constants';
import { CloseAlbumProcessor } from '../worker/close-album.processor';
import { MediaAlbumClosingService } from './media-album-closing.service';
import { JOB_CANCEL_PHOTO_CHARGE, JOB_DROP_PHOTO_ZIP, JOB_PHOTO_NOTICE } from './photo-offer.constants';
import { daysAhead, dbTest, hoursAgo, offerChurch, offerWorld } from './testing';

async function setup() {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const lifecycle = new AlbumLifecycleService(w.prisma, w.albums, w.settings, w.albumNotices, w.jobs, w.audit, w.recognition, w.packages);
  const svc = new MediaAlbumClosingService(w.prisma, lifecycle, w.packages, w.notices, w.jobs);
  const closer = new CloseAlbumProcessor(w.prisma, w.eraser, w.jobs, w.purge);
  const status = async (id: string) => (await w.prisma.mediaAlbum.findUniqueOrThrow({ where: { id } })).status;
  const photos = async (albumId: string) => (await w.prisma.mediaAlbumPhoto.findMany({ where: { albumId }, select: { id: true } })).map((p) => p.id).sort();
  const runClose = (albumId: string) => closer.handle({ id: 'j', tenantId: ch.tenantId, type: JOB_CLOSE_ALBUM, payload: { albumId } } as never);
  const pkg = async (albumId: string, memberId: string) => w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { albumId_memberId: { albumId, memberId } } });
  const notices = async (kind: string) => (await ch.jobs(JOB_PHOTO_NOTICE)).map((j) => j.payload).filter((p) => p.kind === kind);
  return { w, ch, t: ch.tenantId, lifecycle, svc, closer, status, photos, runClose, pkg, notices };
}

dbTest('encerrar: oferecidos expiram, PIX pendente é cancelado, e o que foi entregue fica com os destaques', async () => {
  const s = await setup();
  const { id: albumId } = await s.ch.album();
  const [ana, bia] = [await s.ch.person(), await s.ch.person()];
  const star = await s.ch.photo(albumId, { highlight: true });
  const [delivered, offered, loose] = [await s.ch.photo(albumId), await s.ch.photo(albumId), await s.ch.photo(albumId)];
  await s.ch.link(albumId, delivered, ana);
  await s.ch.link(albumId, offered, bia);
  await s.w.packages.syncAlbum(s.t, albumId);
  await s.w.prisma.$transaction(async (tx) => s.w.packages.release(tx, (await s.pkg(albumId, ana)).id, { reason: 'PAID' }), ALBUM_TX);
  await s.w.prisma.mediaPhotoOrder.create({
    data: { tenantId: s.t, packageId: (await s.pkg(albumId, bia)).id, amountCents: 2000, idempotencyKey: `k-${albumId}`, asaasPaymentId: 'pay_1' },
  });

  const closed = await s.lifecycle.close(s.t, albumId, { id: s.ch.userId });
  assert.deepEqual(closed.closeStats, { photos: 4, highlights: 1, excluded: 0, deleted: 2 });
  assert.deepEqual([(await s.pkg(albumId, ana)).status, (await s.pkg(albumId, bia)).status], ['RELEASED', 'EXPIRED']);
  assert.equal((await s.w.prisma.mediaPhotoOrder.findFirstOrThrow({ where: { tenantId: s.t } })).status, 'CANCELED');
  assert.deepEqual((await s.ch.jobs(JOB_CANCEL_PHOTO_CHARGE)).map((j) => j.payload), [{ asaasPaymentId: 'pay_1' }]);
  await s.runClose(albumId);
  assert.deepEqual(await s.photos(albumId), [star, delivered].sort());
  assert.ok(!(await s.photos(albumId)).includes(loose));
  assert.equal(await s.w.prisma.mediaPersonMatch.count({ where: { albumId } }), 0);
  // Sem as ligações, a entrega continua: o pacote tem itens.
  assert.deepEqual(await s.w.packages.photoIds(await s.pkg(albumId, ana)), [delivered]);
});

dbTest('pago e ainda não liberado: o encerramento espera, e depois da liberação a foto fica', async () => {
  const s = await setup();
  const { id: albumId } = await s.ch.album({ closesAt: hoursAgo(1) });
  const ana = await s.ch.person();
  const photoId = await s.ch.photo(albumId);
  await s.ch.link(albumId, photoId, ana);
  await s.w.packages.syncAlbum(s.t, albumId);
  const paid = await s.w.prisma.financialTransaction.create({
    data: { tenantId: s.t, type: 'MEDIA_PHOTO_PACKAGE', status: 'CONFIRMED', amountCents: 2000, asaasPaymentId: `pay_${albumId}` },
  });
  await s.w.prisma.mediaPhotoOrder.create({
    data: { tenantId: s.t, packageId: (await s.pkg(albumId, ana)).id, amountCents: 2000, idempotencyKey: `k-${albumId}`, asaasPaymentId: `pay_${albumId}`, transactionId: paid.id },
  });
  await assert.rejects(() => s.lifecycle.close(s.t, albumId, { id: s.ch.userId }), /pagamento/);
  await s.svc.autoClose(new Date(), s.t);
  assert.equal(await s.status(albumId), 'PUBLISHED');
  assert.equal(await s.w.orders.afterPaymentConfirmed(s.t, `pay_${albumId}`), true);
  await s.svc.autoClose(new Date(), s.t);
  assert.equal(await s.status(albumId), 'CLOSED');
  assert.deepEqual(await s.w.packages.photoIds(await s.pkg(albumId, ana)), [photoId]);
});

dbTest('pagamento confirmado no meio da limpeza: a foto que acabou de ser entregue não é apagada', async () => {
  const s = await setup();
  const { id: albumId } = await s.ch.album();
  const ana = await s.ch.person();
  const photoId = await s.ch.photo(albumId);
  await s.ch.link(albumId, photoId, ana);
  await s.w.packages.syncAlbum(s.t, albumId);
  await s.lifecycle.close(s.t, albumId, null);
  const erase = s.w.eraser.erase.bind(s.w.eraser);
  s.w.eraser.erase = async (...args) => {
    await s.w.prisma.$transaction(async (tx) => s.w.packages.release(tx, (await s.pkg(albumId, ana)).id, { reason: 'PAID' }), ALBUM_TX);
    return erase(...args);
  };
  assert.equal(await s.closer.deletePhotosBlock(await s.w.prisma.mediaAlbum.findUniqueOrThrow({ where: { id: albumId } })), 'done');
  assert.deepEqual(await s.w.packages.photoIds(await s.pkg(albumId, ana)), [photoId]);
});

dbTest('Pronto ou Publicado com o prazo vencido encerra sozinho; no prazo e em curadoria ficam; repetir não faz nada', async () => {
  const s = await setup();
  const make = async (data: object) => (await s.ch.album(data)).id;
  const [pub, ready] = [await make({ closesAt: hoursAgo(1) }), await make({ status: 'READY', closesAt: hoursAgo(1) })];
  const [soon, curation] = [await make({ closesAt: daysAhead(1) }), await make({ status: 'CURATION', closesAt: null })];
  await s.svc.autoClose(new Date(), s.t);
  assert.deepEqual([await s.status(pub), await s.status(ready), await s.status(soon), await s.status(curation)], ['CLOSED', 'CLOSED', 'PUBLISHED', 'CURATION']);
  await s.svc.autoClose(new Date(), s.t);
  const audits = await s.w.prisma.auditLog.findMany({ where: { tenantId: s.t, action: 'CLOSE' } });
  assert.deepEqual(audits.map((a) => [a.actorUserId, a.meta]), [[null, { auto: true }], [null, { auto: true }]]);
  assert.equal((await s.ch.jobs(JOB_CLOSE_ALBUM)).length, 2);
});

dbTest('últimos dias: um aviso por pacote oferecido e um para a coordenação, uma vez só', async () => {
  const s = await setup();
  const { id: albumId } = await s.ch.album({ closesAt: daysAhead(6) });
  const { id: far } = await s.ch.album({ closesAt: daysAhead(20) });
  const { id: forgotten } = await s.ch.album({ status: 'READY', publishedAt: null, closesAt: daysAhead(3) });
  const [ana, bia] = [await s.ch.person(), await s.ch.person()];
  for (const m of [ana, bia]) await s.ch.link(albumId, await s.ch.photo(albumId), m);
  await s.ch.link(far, await s.ch.photo(far), ana);
  for (const id of [albumId, far]) await s.w.packages.syncAlbum(s.t, id);
  await s.w.prisma.$transaction(async (tx) => s.w.packages.release(tx, (await s.pkg(albumId, ana)).id, { reason: 'PAID' }), ALBUM_TX);
  await Promise.all([s.svc.lastDays(new Date(), s.t), s.svc.lastDays(new Date(), s.t)]);
  await s.svc.lastDays(new Date(), s.t);
  assert.deepEqual(await s.notices('LAST_DAYS'), [{ kind: 'LAST_DAYS', packageId: (await s.pkg(albumId, bia)).id }]);
  const team = await s.notices('LAST_DAYS_TEAM');
  assert.deepEqual(team.sort((a, b) => Number(a.offered) - Number(b.offered)), [
    { kind: 'LAST_DAYS_TEAM', albumId: forgotten, offered: null },
    { kind: 'LAST_DAYS_TEAM', albumId, offered: 1 },
  ]);
});

dbTest('download vencido: o pacote perde os itens e o arquivo único, e a foto só some se ninguém mais a tem', async () => {
  const s = await setup();
  const { id: albumId } = await s.ch.album();
  const [ana, bia] = [await s.ch.person(), await s.ch.person()];
  const [only, both] = [await s.ch.photo(albumId), await s.ch.photo(albumId)];
  const star = await s.ch.photo(albumId, { highlight: true });
  for (const p of [only, both, star]) await s.ch.link(albumId, p, ana);
  await s.ch.link(albumId, both, bia);
  await s.w.packages.syncAlbum(s.t, albumId);
  for (const m of [ana, bia]) await s.w.prisma.$transaction(async (tx) => s.w.packages.release(tx, (await s.pkg(albumId, m)).id, { reason: 'PAID' }), ALBUM_TX);
  await s.lifecycle.close(s.t, albumId, null);
  await s.runClose(albumId);
  assert.equal((await s.photos(albumId)).length, 3);
  const zipKey = `tenants/${s.t}/media/zip/a.zip`;
  await s.w.prisma.mediaPhotoPackage.update({ where: { id: (await s.pkg(albumId, ana)).id }, data: { downloadUntil: hoursAgo(1), zipKey } });
  await s.svc.purgeExpiredDownloads(new Date(), s.t);
  assert.deepEqual((await s.ch.jobs(JOB_DROP_PHOTO_ZIP)).map((j) => j.payload), [{ key: zipKey }]);
  assert.ok((await s.ch.jobs(JOB_CLOSE_ALBUM)).length >= 2, 'a limpeza volta à fila');
  await s.runClose(albumId);
  assert.deepEqual(await s.photos(albumId), [both, star].sort());
  assert.deepEqual(await s.w.packages.photoIds(await s.pkg(albumId, bia)), [both]);
  await s.svc.purgeExpiredDownloads(new Date(), s.t);
});
