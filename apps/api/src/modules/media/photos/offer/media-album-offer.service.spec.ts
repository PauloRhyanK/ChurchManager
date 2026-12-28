import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { VALIDATION_PIPE_OPTIONS } from '../../../../validation-options';
import { REQUIRE_MEDIA_ACCESS_KEY } from '../../access/require-media-access.decorator';
import { PutPhotoSettingsDto } from '../dto/photos.dto';
import { ALBUM_TX, JOB_CLOSE_ALBUM } from '../photos.constants';
import { AlbumOfferController } from './album-offer.controller';
import { CourtesyDto, FreeDto, PackagesQueryDto, PublishDto } from './dto/offer.dto';
import { MediaAlbumOfferService } from './media-album-offer.service';
import { JOB_DROP_PHOTO_ZIP, JOB_PHOTO_NOTICE } from './photo-offer.constants';
import { bornYearsAgo, daysAhead, dbTest, hoursAgo, offerChurch, offerWorld } from './testing';

const conflict = (message: RegExp) => (e: Error) => {
  assert.ok(e instanceof ConflictException, String(e));
  assert.match(e.message, message);
  return true;
};
const q = (over = {}) => Object.assign(new PackagesQueryDto(), over);

async function setup(album: object = {}) {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const a = await ch.album(album);
  const svc = new MediaAlbumOfferService(w.prisma, w.albums, w.packages, w.notices, w.uploads, w.audit);
  const row = () => w.prisma.mediaAlbum.findUniqueOrThrow({ where: { id: a.id } });
  const pkgOf = (memberId: string) => w.prisma.mediaPhotoPackage.findUnique({ where: { albumId_memberId: { albumId: a.id, memberId } } });
  /** Pessoa com uma foto confirmada no álbum. */
  const inPhoto = async (data = {}) => {
    const memberId = await ch.person(data);
    const photoId = await ch.photo(a.id);
    await ch.link(a.id, photoId, memberId);
    return { memberId, photoId };
  };
  const sync = () => w.packages.syncAlbum(ch.tenantId, a.id);
  let n = 0;
  const order = async (packageId: string, data: object, txStatus?: string) => {
    n += 1;
    const t = txStatus
      ? await w.prisma.financialTransaction.create({ data: { tenantId: ch.tenantId, type: 'MEDIA_PHOTO_PACKAGE', status: txStatus as never, amountCents: 1000 } as never })
      : null;
    return w.prisma.mediaPhotoOrder.create({
      data: { tenantId: ch.tenantId, packageId, amountCents: 1000, idempotencyKey: `chave-${a.id}-${n}`, transactionId: t?.id ?? null, ...data },
    });
  };
  const audits = (entityType: string, action: string) => w.prisma.auditLog.findMany({ where: { tenantId: ch.tenantId, entityType, action } });
  return { w, ch, t: ch.tenantId, albumId: a.id, svc, row, pkgOf, inPhoto, sync, order, audits, COORD: ch.coordinator, PHOTOS: ch.photosTeam };
}

dbTest('publicar: só Pronto, sem reconhecimento rodando e com prazo no futuro; só a coordenação', async () => {
  const curation = await setup({ status: 'CURATION', publishedAt: null });
  await assert.rejects(() => curation.svc.publish(curation.COORD, curation.albumId), conflict(/Pronto/));
  const late = await setup({ status: 'READY', publishedAt: null, closesAt: hoursAgo(1) });
  await assert.rejects(() => late.svc.publish(late.COORD, late.albumId), conflict(/prazo/i));
  const s = await setup({ status: 'READY', publishedAt: null });
  const recognition = await s.w.prisma.mediaAlbumRecognition.create({
    data: { tenantId: s.t, albumId: s.albumId, engine: 'fake', status: 'MATCHING', startedAt: hoursAgo(1), indexExpiresAt: daysAhead(30) },
  });
  await assert.rejects(() => s.svc.publish(s.COORD, s.albumId), conflict(/reconhecimento/i));
  await assert.rejects(() => s.svc.publish(s.PHOTOS, s.albumId), ForbiddenException);
  assert.equal((await s.row()).status, 'READY');

  // Reconhecimento que falhou não impede: as marcações à mão valem.
  await s.w.prisma.mediaAlbumRecognition.update({ where: { id: recognition.id }, data: { status: 'FAILED' } });
  const { memberId } = await s.inPhoto();
  assert.equal((await s.w.albums.get(s.COORD, s.albumId)).permissions.canPublish, true);
  assert.equal((await s.w.albums.get(s.PHOTOS, s.albumId)).permissions.canPublish, false);
  assert.equal((await s.w.albums.get(s.COORD, s.albumId)).offer, null);
  const dto = await s.svc.publish(s.COORD, s.albumId);
  assert.deepEqual([dto.status, dto.displayState, dto.freeRelease, dto.offer], ['PUBLISHED', 'PUBLISHED', false, { packages: 1, viewed: 0, released: 0, removalRequests: 0 }]);
  assert.deepEqual([dto.permissions.canPublish, dto.permissions.canClose, dto.permissions.canCurate, dto.permissions.canExclude], [false, true, false, true]);
  assert.ok((await s.row()).publishedAt);
  assert.equal((await s.pkgOf(memberId))!.status, 'OFFERED');
  assert.equal((await s.audits('MediaAlbum', 'PUBLISH')).length, 1);
  await assert.rejects(() => s.svc.publish(s.COORD, s.albumId), conflict(/Pronto/));
  const other = await offerChurch(s.w);
  await assert.rejects(() => s.svc.publish(other.coordinator, s.albumId), NotFoundException);
});

dbTest('dois cliques em publicar: um só vale, e cada pessoa recebe um aviso', async () => {
  const s = await setup({ status: 'READY', publishedAt: null });
  await s.inPhoto();
  const out = await Promise.allSettled([s.svc.publish(s.COORD, s.albumId), s.svc.publish(s.COORD, s.albumId)]);
  assert.equal(out.filter((o) => o.status === 'fulfilled').length, 1);
  assert.equal((await s.ch.jobs(JOB_PHOTO_NOTICE)).length, 1);
});

dbTest('sem custo: libera os oferecidos, e os pacotes seguintes nascem liberados; desligar não desfaz', async () => {
  const s = await setup();
  const { memberId } = await s.inPhoto();
  await s.sync();
  await assert.rejects(() => s.svc.setFree(s.PHOTOS, s.albumId, true), ForbiddenException);
  const dto = await s.svc.setFree(s.COORD, s.albumId, true);
  assert.deepEqual([dto.freeRelease, dto.offer], [true, { packages: 1, viewed: 0, released: 1, removalRequests: 0 }]);
  assert.deepEqual([(await s.pkgOf(memberId))!.status, (await s.pkgOf(memberId))!.releaseReason], ['RELEASED', 'FREE_ALBUM']);
  assert.deepEqual((await s.audits('MediaAlbum', 'FREE_RELEASE'))[0].meta, { free: true, released: 1 });
  await s.svc.setFree(s.COORD, s.albumId, false);
  assert.equal((await s.pkgOf(memberId))!.status, 'RELEASED');
  const open = await setup({ status: 'CURATION', publishedAt: null });
  await assert.rejects(() => open.svc.setFree(open.COORD, open.albumId, true), ConflictException);
});

dbTest('resumo antes de publicar: quantas pessoas e quantas serão avisadas', async () => {
  const s = await setup({ status: 'READY', publishedAt: null });
  const a = await s.inPhoto();
  const noMail = await s.inPhoto({ email: null });
  await s.inPhoto();
  await s.inPhoto({ birthDate: bornYearsAgo(10) });
  for (const id of [a.memberId, noMail.memberId]) await s.ch.consent(id, 'PHOTO_SEARCH');
  const sum = await s.svc.summary(s.PHOTOS, s.albumId);
  assert.deepEqual([sum.people, sum.toNotify, sum.packages], [3, 1, 0]);
});

dbTest('valor e total só para a coordenação; devolvido fica fora do total, em dobro entra', async () => {
  const s = await setup();
  const [ana, bia, caio] = [await s.inPhoto({ fullName: 'Ana Souza' }), await s.inPhoto({ fullName: 'Bia Lima' }), await s.inPhoto({ fullName: 'Caio Reis' })];
  await s.sync();
  const [pa, pb, pc] = [(await s.pkgOf(ana.memberId))!, (await s.pkgOf(bia.memberId))!, (await s.pkgOf(caio.memberId))!];
  for (const [id, reason] of [[pa.id, 'PAID'], [pb.id, 'COURTESY']] as const) {
    await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, id, { reason }), ALBUM_TX);
  }
  await s.order(pa.id, { status: 'CONFIRMED', amountCents: 2000, confirmedAt: hoursAgo(2) }, 'REFUNDED');
  await s.order(pa.id, { status: 'CONFIRMED', amountCents: 1000, duplicate: true, confirmedAt: hoursAgo(1) }, 'CONFIRMED');
  await s.order(pc.id, { amountCents: 700, asaasPaymentId: 'pay_x' });
  await s.w.prisma.mediaPhotoPackage.update({ where: { id: pc.id }, data: { firstViewedAt: new Date() } });
  await s.w.prisma.mediaAlbumPhoto.update({ where: { id: ana.photoId }, data: { removalRequestedAt: new Date(), removalRequestedById: ana.memberId, removalNote: 'Prefiro não' } });

  const sum = await s.svc.summary(s.COORD, s.albumId);
  assert.deepEqual(sum, {
    people: 3, toNotify: 0, packages: 3, viewed: 1, released: { PAID: 1, FREE_ALBUM: 0, COURTESY: 1 },
    removalRequests: 1, duplicatePayments: 1, undelivered: 0, refunded: 1, totalCents: 1000,
  });
  assert.equal('totalCents' in (await s.svc.summary(s.PHOTOS, s.albumId)), false);

  const list = await s.svc.listPackages(s.COORD, s.albumId, q());
  assert.deepEqual(list.items.map((i) => [i.member.name, i.photos, i.status]), [['Ana Souza', 1, 'RELEASED'], ['Bia Lima', 1, 'RELEASED'], ['Caio Reis', 1, 'OFFERED']]);
  assert.deepEqual(list.items.map((i) => i.payment), [
    { state: 'PAID', duplicate: true, amountCents: 1000 }, null, { state: 'PENDING', duplicate: false, amountCents: 700 },
  ]);
  const team = await s.svc.listPackages(s.PHOTOS, s.albumId, q());
  assert.ok(team.items.every((i) => !i.payment || !('amountCents' in i.payment)));
  assert.deepEqual((await s.svc.listPackages(s.COORD, s.albumId, q({ status: 'OFFERED' }))).items.map((i) => i.id), [pc.id]);
  assert.deepEqual((await s.svc.listPackages(s.COORD, s.albumId, q({ q: 'bia' }))).items.map((i) => i.id), [pb.id]);

  const { items } = await s.w.photos.list(s.COORD, s.albumId, { view: 'removalRequested' });
  assert.deepEqual(items.map((p) => [p.id, p.removalRequest?.by, p.removalRequest?.note]), [[ana.photoId, 'Ana Souza', 'Prefiro não']]);
});

dbTest('cortesia: coordenação, com motivo, uma vez; pacote de outro álbum não existe', async () => {
  const s = await setup();
  const { memberId } = await s.inPhoto();
  await s.sync();
  const { id } = (await s.pkgOf(memberId))!;
  await assert.rejects(() => s.svc.courtesy(s.PHOTOS, s.albumId, id, 'Visitante'), ForbiddenException);
  const out = await s.svc.courtesy(s.COORD, s.albumId, id, 'Visitante');
  assert.deepEqual([out.status, out.releaseReason], ['RELEASED', 'COURTESY']);
  const pkg = (await s.pkgOf(memberId))!;
  assert.deepEqual([pkg.releasedById, pkg.releasedByName, pkg.releaseNote], [s.ch.userId, 'Pessoa Fictícia', 'Visitante']);
  await assert.rejects(() => s.svc.courtesy(s.COORD, s.albumId, id, 'De novo'), ConflictException);
  const other = await s.ch.album();
  await assert.rejects(() => s.svc.courtesy(s.COORD, other.id, id, 'Visitante'), NotFoundException);
});

dbTest('reenviar o aviso: só a quem autorizou e uma vez por dia, mesmo com dois cliques', async () => {
  const s = await setup();
  const { memberId } = await s.inPhoto();
  await s.sync();
  const { id } = (await s.pkgOf(memberId))!;
  const sent = async () => (await s.ch.jobs(JOB_PHOTO_NOTICE)).length;
  const before = await sent();
  await assert.rejects(() => s.svc.resendNotice(s.PHOTOS, s.albumId, id), conflict(/não autorizou/));
  await s.ch.consent(memberId, 'COMMUNICATION');
  const out = await Promise.allSettled([s.svc.resendNotice(s.PHOTOS, s.albumId, id), s.svc.resendNotice(s.PHOTOS, s.albumId, id)]);
  assert.equal(out.filter((o) => o.status === 'fulfilled').length, 1);
  assert.equal(await sent(), before + 1);
  await assert.rejects(() => s.svc.resendNotice(s.PHOTOS, s.albumId, id), conflict(/hoje/));
  await s.w.prisma.mediaPhotoPackage.update({ where: { id }, data: { noticeSentAt: hoursAgo(25) } });
  await s.svc.resendNotice(s.PHOTOS, s.albumId, id);
});

dbTest('álbum publicado: tirar e devolver valem; apagar é da coordenação e descarta o arquivo único; reabrir a curadoria não vale', async () => {
  const s = await setup();
  const { memberId, photoId } = await s.inPhoto();
  await s.sync();
  const { id } = (await s.pkgOf(memberId))!;
  const batch = (user: typeof s.COORD, action: string, ids = [photoId]) => s.w.photos.batch(user, s.albumId, { ids, action, ...(action === 'EXCLUDE' ? { reason: 'QUALITY' } : {}) } as never);

  // Tirada da oferta a única foto, o pacote oferecido some na rotina: ninguém paga por nada.
  const bia = await s.inPhoto();
  await s.sync();
  const pix = await s.order((await s.pkgOf(bia.memberId))!.id, { asaasPaymentId: 'pay_bia' });
  assert.deepEqual(await batch(s.PHOTOS, 'EXCLUDE', [bia.photoId]), { updated: 1 });
  await s.sync();
  assert.equal((await s.pkgOf(bia.memberId))!.status, 'EXPIRED');
  assert.equal((await s.w.prisma.mediaPhotoOrder.findUniqueOrThrow({ where: { id: pix.id } })).status, 'CANCELED');
  await s.w.prisma.mediaAlbumPhoto.update({ where: { id: bia.photoId }, data: { removalRequestedAt: new Date(), removalRequestedById: bia.memberId, removalNote: 'x' } });
  assert.deepEqual(await batch(s.PHOTOS, 'RESTORE', [bia.photoId]), { updated: 1 });
  const restored = await s.w.prisma.mediaAlbumPhoto.findUniqueOrThrow({ where: { id: bia.photoId } });
  assert.deepEqual([restored.excluded, restored.removalRequestedAt, restored.removalRequestedById, restored.removalNote], [false, null, null, null]);
  assert.equal((await s.pkgOf(bia.memberId))!.status, 'OFFERED', 'a pessoa volta a ter a foto');

  await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, id, { reason: 'PAID' }), ALBUM_TX);
  const zipKey = `tenants/${s.t}/media/zip/a.zip`;
  await s.w.prisma.mediaPhotoPackage.update({ where: { id }, data: { zipKey, zipBuiltAt: new Date() } });
  await assert.rejects(() => batch(s.PHOTOS, 'DELETE'), ForbiddenException);
  assert.deepEqual(await batch(s.COORD, 'DELETE'), { updated: 1 });
  assert.equal((await s.pkgOf(memberId))!.zipKey, null);
  assert.deepEqual((await s.ch.jobs(JOB_DROP_PHOTO_ZIP)).map((j) => j.payload), [{ key: zipKey }]);
  assert.equal(await s.w.prisma.mediaPhotoPackageItem.count({ where: { packageId: id } }), 0);
  await assert.rejects(() => s.w.photos.batch(s.COORD, s.albumId, { ids: [bia.photoId], action: 'HIGHLIGHT' }), ConflictException);
});

dbTest('desfazer logo em seguida: o pacote, o PIX e o aviso continuam os mesmos; menor de idade apaga as ligações', async () => {
  const s = await setup();
  const { memberId, photoId } = await s.inPhoto();
  await s.sync();
  const { id } = (await s.pkgOf(memberId))!;
  const pix = await s.order(id, { asaasPaymentId: 'pay_1' });
  const batch = (dto: object) => s.w.photos.batch(s.PHOTOS, s.albumId, { ids: [photoId], ...dto } as never);
  const matches = () => s.w.prisma.mediaPersonMatch.count({ where: { albumPhotoId: photoId } });
  await batch({ action: 'EXCLUDE', reason: 'QUALITY' });
  assert.equal(await matches(), 1);
  assert.deepEqual((await s.w.matches.people(s.t, s.albumId)).items, [], 'fora da oferta, não aparece na conferência');
  assert.equal((await s.w.matches.list(s.t, s.albumId, { page: 1, limit: 10 } as never)).total, 0);
  await batch({ action: 'RESTORE' });
  await s.sync();
  assert.deepEqual([(await s.pkgOf(memberId))!.id, (await s.pkgOf(memberId))!.status], [id, 'OFFERED']);
  assert.equal((await s.w.prisma.mediaPhotoOrder.findUniqueOrThrow({ where: { id: pix.id } })).status, 'PENDING');
  assert.equal((await s.ch.jobs(JOB_PHOTO_NOTICE)).length, 1);
  await batch({ action: 'EXCLUDE', reason: 'MINOR' });
  assert.equal(await matches(), 0);
});

dbTest('pedido de retirada: a coordenação decide mesmo com destaque e com o álbum encerrado; a equipe e fotos sem pedido, não', async () => {
  const s = await setup();
  const ask = (id: string) =>
    s.w.prisma.mediaAlbumPhoto.update({ where: { id }, data: { removalRequestedAt: new Date(), removalNote: 'x' } });
  const batch = (user: typeof s.COORD, action: string, id: string) =>
    s.w.photos.batch(user, s.albumId, { ids: [id], action, ...(action === 'EXCLUDE' ? { reason: 'OTHER' } : {}) } as never);
  const read = (id: string) => s.w.prisma.mediaAlbumPhoto.findUnique({ where: { id } });

  // No ar: manter fora encerra o pedido, mesmo se a foto já estava fora pelo mesmo motivo.
  const kept = await s.ch.photo(s.albumId, { excluded: true, excludeReason: 'OTHER' });
  await ask(kept);
  assert.deepEqual(await batch(s.COORD, 'EXCLUDE', kept), { updated: 1 });
  assert.deepEqual([(await read(kept))!.excluded, (await read(kept))!.removalRequestedAt], [true, null]);
  // Destaque com pedido: sai do destaque e pode ser apagado.
  const [star, plain] = [await s.ch.photo(s.albumId, { highlight: true }), await s.ch.photo(s.albumId, { highlight: true })];
  await ask(star);
  await assert.rejects(() => batch(s.PHOTOS, 'UNHIGHLIGHT', star), ConflictException);
  await assert.rejects(() => batch(s.COORD, 'UNHIGHLIGHT', plain), ConflictException);
  await batch(s.COORD, 'UNHIGHLIGHT', star);
  await batch(s.COORD, 'DELETE', star);
  assert.equal(await read(star), null);

  const ids = [await s.ch.photo(s.albumId), await s.ch.photo(s.albumId), await s.ch.photo(s.albumId), await s.ch.photo(s.albumId, { highlight: true })];
  for (const id of ids) await ask(id);
  await s.w.prisma.mediaAlbum.update({ where: { id: s.albumId }, data: { status: 'CLOSED', closedAt: new Date() } });
  const dto = await s.w.albums.get(s.COORD, s.albumId);
  assert.deepEqual([dto.permissions.canSettleRemovals, dto.permissions.canExclude, dto.offer?.removalRequests], [true, false, 4]);
  assert.equal((await s.w.albums.get(s.PHOTOS, s.albumId)).permissions.canSettleRemovals, false);
  for (const action of ['EXCLUDE', 'RESTORE', 'DELETE']) await assert.rejects(() => batch(s.PHOTOS, action, ids[0]), ConflictException, action);
  await assert.rejects(() => batch(s.COORD, 'DELETE', kept), ConflictException, 'sem pedido, encerrado não muda');
  await assert.rejects(() => batch(s.COORD, 'HIGHLIGHT', ids[0]), ConflictException);
  await batch(s.COORD, 'EXCLUDE', ids[0]);
  await batch(s.COORD, 'RESTORE', ids[1]);
  await batch(s.COORD, 'DELETE', ids[2]);
  assert.deepEqual([(await read(ids[0]))!.removalRequestedAt, (await read(ids[1]))!.removalRequestedAt, await read(ids[2])], [null, null, null]);
  await batch(s.COORD, 'UNHIGHLIGHT', ids[3]);
  assert.equal((await s.ch.jobs(JOB_CLOSE_ALBUM)).length, 1, 'sem destaque, a foto volta a ser do encerramento');
});

dbTest('arquivo único montado entre a conferência e o apagamento da foto também é descartado', async () => {
  const s = await setup();
  const { memberId, photoId } = await s.inPhoto();
  await s.sync();
  const { id } = (await s.pkgOf(memberId))!;
  await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, id, { reason: 'PAID' }), ALBUM_TX);
  const zipKey = `tenants/${s.t}/media/zip/b.zip`;
  const erase = s.w.eraser.erase.bind(s.w.eraser);
  s.w.eraser.erase = async (...args) => {
    await s.w.prisma.mediaPhotoPackage.update({ where: { id }, data: { zipKey, zipBuiltAt: new Date() } });
    return erase(...args);
  };
  await s.w.photos.batch(s.COORD, s.albumId, { ids: [photoId], action: 'DELETE' });
  assert.equal((await s.pkgOf(memberId))!.zipKey, null);
  assert.deepEqual((await s.ch.jobs(JOB_DROP_PHOTO_ZIP)).map((j) => j.payload), [{ key: zipKey }]);
});

dbTest('pagamento sem foto para entregar aparece no resumo até ser devolvido', async () => {
  const s = await setup();
  const { memberId, photoId } = await s.inPhoto();
  await s.sync();
  const { id } = (await s.pkgOf(memberId))!;
  await s.w.prisma.mediaPersonMatch.deleteMany({ where: { albumPhotoId: photoId } });
  await s.w.prisma.$transaction((tx) => s.w.packages.release(tx, id, { reason: 'PAID' }), ALBUM_TX);
  const paid = await s.order(id, { status: 'CONFIRMED', confirmedAt: new Date() }, 'CONFIRMED');
  assert.equal((await s.svc.summary(s.COORD, s.albumId)).undelivered, 1);
  await s.w.prisma.financialTransaction.update({ where: { id: paid.transactionId! }, data: { status: 'REFUNDED' } });
  assert.equal((await s.svc.summary(s.COORD, s.albumId)).undelivered, 0);
});

dbTest('configurações: texto da contribuição e dias do último aviso', async () => {
  const s = await setup();
  const base = { watermarkOpacity: 30, offerDays: 60, notifyEmails: [] };
  const out = await s.w.settings.put(s.COORD, { ...base, contributionText: 'Vai para as câmeras.', lastDaysNotice: 5 });
  assert.deepEqual([out.contributionText, out.lastDaysNotice], ['Vai para as câmeras.', 5]);
  const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);
  const as = (metatype: unknown, body: object) => pipe.transform(body, { type: 'body', metatype: metatype as never });
  assert.equal((await as(PutPhotoSettingsDto, { ...base, contributionText: '  ', lastDaysNotice: 7 })).contributionText, null);
  for (const [dto, body] of [
    [PutPhotoSettingsDto, { ...base, lastDaysNotice: 0 }], [PutPhotoSettingsDto, { ...base, lastDaysNotice: 31 }],
    [PutPhotoSettingsDto, { ...base, lastDaysNotice: 7, contributionText: 'x'.repeat(121) }],
    [PublishDto, {}], [PublishDto, { confirm: false }], [FreeDto, { free: 'sim' }], [CourtesyDto, { note: '  a ' }], [PackagesQueryDto, { status: 'X' }],
  ] as const) await assert.rejects(() => as(dto, body), BadRequestException, JSON.stringify(body));
});

test('rotas da oferta: leitura para as fotos; publicar, sem custo e cortesia só para a coordenação', () => {
  const proto = AlbumOfferController.prototype as unknown as Record<string, object>;
  const need = (name: string) =>
    ((Reflect.getMetadata(REQUIRE_MEDIA_ACCESS_KEY, proto[name]) ?? Reflect.getMetadata(REQUIRE_MEDIA_ACCESS_KEY, AlbumOfferController)) as { module: string; level: string }[])
      .map((r) => `${r.module}:${r.level}`).join(' ');
  assert.deepEqual(
    Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor').map((n) => [n, Reflect.getMetadata('path', proto[n]), need(n)]),
    [
      ['publish', 'publish', 'MEDIA_ADMIN:EDIT'],
      ['setFree', 'free', 'MEDIA_ADMIN:EDIT'],
      ['summary', 'offer', 'MEDIA_PHOTOS:VIEW MEDIA_ADMIN:VIEW'],
      ['listPackages', 'packages', 'MEDIA_PHOTOS:VIEW MEDIA_ADMIN:VIEW'],
      ['courtesy', 'packages/:packageId/release', 'MEDIA_ADMIN:EDIT'],
      ['resendNotice', 'packages/:packageId/resend-notice', 'MEDIA_PHOTOS:EDIT MEDIA_ADMIN:EDIT'],
    ],
  );
});

