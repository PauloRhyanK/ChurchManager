import assert from 'node:assert/strict';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ReadySiteIdentity } from '../../../members/site/site-identity';
import { bornYearsAgo, daysAhead, dbTest, hoursAgo, offerChurch, offerWorld, readyIdentity, type Offer } from '../offer/testing';
import { SiteEnrollmentService } from './site-enrollment.service';
import { SitePhotosService } from './site-photos.service';

const codeOf = (code: string) => (e: { getResponse(): unknown }) => (e.getResponse() as { code?: string }).code === code;

/** Uma igreja, um álbum no ar, Ana com `photos` fotos e o pacote já criado. */
async function scene(photos = 1, opts: { album?: object; person?: object } = {}) {
  const w = offerWorld();
  const site = new SitePhotosService(w.prisma, w.packages, w.orders, w.notices, w.photos, w.settings, w.memberSettings, w.audit, w.storage as never, w.zip, new SiteEnrollmentService(w.prisma, w.gate, w.references, w.enrollments, w.memberSettings, w.consents, w.purge, w.audit));
  const ch = await offerChurch(w);
  const album = await ch.album(opts.album);
  const ana = await ch.person({ fullName: 'Ana Souza', cpf: '52998224725', ...opts.person });
  const ids: string[] = [];
  for (let i = 0; i < photos; i += 1) {
    const id = await ch.photo(album.id);
    await ch.link(album.id, id, ana);
    ids.push(id);
  }
  await w.packages.syncAlbum(ch.tenantId, album.id);
  const who = await readyIdentity(w, ch.tenantId, ana);
  const asset = async (id: string) => (await w.prisma.mediaAlbumPhoto.findUniqueOrThrow({ where: { id }, include: { asset: true } })).asset;
  const pkg = () => w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { albumId_memberId: { albumId: album.id, memberId: ana } } });
  const release = async () => {
    const { id } = await pkg();
    await w.prisma.$transaction((tx) => w.packages.release(tx, id, { reason: 'COURTESY' }));
  };
  return { w, site, ch, album, ana, ids, who, asset, pkg, release };
}
const newer = (w: Offer, albumId: string, date: string) => w.prisma.mediaAlbum.update({ where: { id: albumId }, data: { date: new Date(date) } });

dbTest('pacote oferecido: só a prévia com marca; nada sai da versão web, da miniatura ou do original; foto sem prévia fica de fora', async () => {
  const s = await scene(3);
  const [a, b, c] = await Promise.all(s.ids.map(s.asset));
  await s.w.prisma.mediaAsset.update({ where: { id: b.id }, data: { watermarkKey: null } });
  const view = await s.site.album(s.who, s.album.id);
  assert.deepEqual(s.w.storage.signed, [a.watermarkKey, c.watermarkKey]);
  assert.equal(s.w.storage.downloads.length, 0);
  assert.ok(view.photos.every((p) => p.viewUrl === null && p.previewUrl !== null));
  assert.deepEqual([view.photos[0].width, view.photos[0].height], [1280, 853]);
  assert.deepEqual([view.status, view.zip, view.pendingOrder], ['OFFERED', null, null]);
  assert.deepEqual(view.offer, {
    minCents: 500, maxCents: 15000, stepCents: 100, defaultCents: 2000,
    contributionText: 'O valor vai para o ministério de mídia.', needsCpf: false,
  });
  const text = JSON.stringify(view);
  for (const asset of [a, b, c]) for (const key of [asset.storageKey, asset.webKey, asset.thumbKey]) assert.ok(!text.includes(key!));
});

dbTest('a primeira visita fica marcada, e a segunda não muda a marca', async () => {
  const s = await scene();
  assert.equal((await s.pkg()).firstViewedAt, null);
  await s.site.album(s.who, s.album.id);
  const first = (await s.pkg()).firstViewedAt;
  assert.ok(first);
  await s.site.album(s.who, s.album.id);
  assert.deepEqual((await s.pkg()).firstViewedAt, first);
});

dbTest('texto da igreja e falta de CPF aparecem na oferta', async () => {
  const s = await scene(1, { person: { cpf: null } });
  await s.w.prisma.mediaPhotoSettings.upsert({
    where: { tenantId: s.ch.tenantId }, create: { tenantId: s.ch.tenantId, contributionText: 'Vai para as câmeras.' }, update: { contributionText: 'Vai para as câmeras.' },
  });
  const { offer } = await s.site.album(s.who, s.album.id);
  assert.deepEqual([offer!.contributionText, offer!.needsCpf], ['Vai para as câmeras.', true]);
});

dbTest('lista: só álbuns com foto da pessoa, do mais novo ao mais antigo, com capa dela e com marca enquanto oferecido', async () => {
  const s = await scene(2);
  const other = await s.ch.album({ title: 'Outro culto' });
  await newer(s.w, other.id, '2026-12-21');
  const photo = await s.ch.photo(other.id);
  await s.ch.link(other.id, photo, s.ana);
  await s.ch.link(other.id, await s.ch.photo(other.id), s.ana, 'PENDING');
  await s.w.packages.syncAlbum(s.ch.tenantId, other.id);
  const me = await s.site.me(s.who);
  assert.deepEqual(me.albums.map((a) => [a.albumId, a.photos, a.status]), [[other.id, 1, 'OFFERED'], [s.album.id, 2, 'OFFERED']]);
  assert.deepEqual(s.w.storage.signed.sort(), [(await s.asset(photo)).watermarkKey, (await s.asset(s.ids[0])).watermarkKey].sort());
  assert.deepEqual([me.state, me.member, me.needsBirthDate, me.isMinor, me.term?.version], ['READY', { firstName: 'Ana' }, false, false, '1']);
  assert.equal(me.albums[1].date, '2026-12-14');
  assert.deepEqual(me.enrollment, { status: 'NONE', rejectReason: null, updatedAt: null });
});

dbTest('lista: álbum recolhido some; liberado continua até o prazo de baixar, mesmo com o álbum encerrado', async () => {
  const s = await scene();
  await s.w.prisma.mediaAlbum.update({ where: { id: s.album.id }, data: { status: 'CLOSED' } });
  assert.deepEqual((await s.site.me(s.who)).albums, []);
  await s.release();
  // O encerramento apaga as ligações: o pacote vive dos itens.
  await s.w.prisma.mediaPersonMatch.deleteMany({ where: { albumId: s.album.id } });
  const [row] = (await s.site.me(s.who)).albums;
  assert.deepEqual([row.status, row.photos], ['RELEASED', 1]);
  await s.w.prisma.mediaPhotoPackage.updateMany({ where: { albumId: s.album.id }, data: { downloadUntil: hoursAgo(1) } });
  assert.deepEqual((await s.site.me(s.who)).albums, []);
});

dbTest('sem ficha pronta vem só o estado; menor de 18 pela ficha não vê álbum nenhum', async () => {
  const s = await scene();
  assert.deepEqual(await s.site.me({ ...s.who, state: 'NO_PROFILE', member: null }), {
    state: 'NO_PROFILE', member: null, enrollment: null, term: null, needsBirthDate: false, isMinor: false, albums: [],
  });
  const minor: ReadySiteIdentity = { ...s.who, member: { ...s.who.member, birthDate: bornYearsAgo(15) } };
  const me = await s.site.me(minor);
  assert.deepEqual([me.isMinor, me.albums], [true, []]);
  await assert.rejects(() => s.site.album(minor, s.album.id), codeOf('MINOR'));
  await assert.rejects(() => s.site.download(minor, s.album.id, s.ids[0]), codeOf('MINOR'));
});

dbTest('baixar pacote oferecido responde 403 e não assina nada; pacote sem foto responde 404', async () => {
  const s = await scene();
  await assert.rejects(() => s.site.download(s.who, s.album.id, s.ids[0]), codeOf('NOT_RELEASED'));
  assert.equal(s.w.storage.downloads.length + s.w.storage.signed.length, 0);
  await s.w.prisma.mediaPersonMatch.updateMany({ where: { albumId: s.album.id }, data: { status: 'REJECTED' } });
  await assert.rejects(() => s.site.album(s.who, s.album.id), NotFoundException);
});

dbTest('pacote liberado: versão web na tela, original no download, contagem e auditoria uma vez por dia; prazo vencido responde 403', async () => {
  const s = await scene();
  await s.release();
  const asset = await s.asset(s.ids[0]);
  const view = await s.site.album(s.who, s.album.id);
  assert.deepEqual(s.w.storage.signed, [asset.webKey]);
  assert.deepEqual([view.photos[0].previewUrl, view.photos[0].width, view.offer, view.zip], [null, 1600, null, { status: 'NONE' }]);
  const out = await s.site.download(s.who, s.album.id, s.ids[0]);
  assert.equal(out.fileName, asset.originalName);
  const left = new Date(out.expiresAt).getTime() - Date.now();
  assert.ok(left > 4 * 60_000 && left <= 5 * 60_000);
  await s.site.download(s.who, s.album.id, s.ids[0]);
  assert.deepEqual(s.w.storage.downloads[0], [asset.storageKey, asset.originalName]);
  const pkg = await s.pkg();
  assert.equal(pkg.downloads, 2);
  assert.equal(await s.w.prisma.auditLog.count({ where: { entityId: pkg.id, action: 'DOWNLOAD' } }), 1);
  await s.w.prisma.mediaPhotoPackage.update({ where: { id: pkg.id }, data: { downloadUntil: hoursAgo(1) } });
  await assert.rejects(() => s.site.download(s.who, s.album.id, s.ids[0]), ForbiddenException);
  await assert.rejects(() => s.site.album(s.who, s.album.id), NotFoundException);
});

dbTest('ninguém lê pacote nem foto de outra pessoa ou de outra igreja', async () => {
  const s = await scene();
  await s.release();
  const bia = await s.ch.person({ fullName: 'Bia Lima' });
  const biaPhoto = await s.ch.photo(s.album.id);
  await s.ch.link(s.album.id, biaPhoto, bia);
  const biaWho = await readyIdentity(s.w, s.ch.tenantId, bia);
  await assert.rejects(() => s.site.album(biaWho, s.album.id), NotFoundException);
  await assert.rejects(() => s.site.download(biaWho, s.album.id, s.ids[0]), NotFoundException);
  await assert.rejects(() => s.site.download(s.who, s.album.id, biaPhoto), NotFoundException);
  await assert.rejects(() => s.site.notMe(s.who, s.album.id, biaPhoto), NotFoundException);
  await assert.rejects(() => s.site.requestRemoval(s.who, s.album.id, biaPhoto), NotFoundException);
  const elsewhere = await offerChurch(s.w);
  const stranger = { ...s.who, tenant: await s.w.prisma.tenant.findUniqueOrThrow({ where: { id: elsewhere.tenantId } }) };
  await assert.rejects(() => s.site.album(stranger, s.album.id), NotFoundException);
});

dbTest('"não sou eu" num pacote oferecido: a ligação é recusada pela pessoa e o reconhecimento não a refaz', async () => {
  const s = await scene(2);
  assert.deepEqual(await s.site.notMe(s.who, s.album.id, s.ids[0]), { photos: 1 });
  const match = await s.w.prisma.mediaPersonMatch.findFirstOrThrow({ where: { albumPhotoId: s.ids[0] } });
  assert.deepEqual([match.status, match.rejectedBy, !!match.decidedAt], ['REJECTED', 'MEMBER', true]);
  assert.equal(await s.w.prisma.auditLog.count({ where: { entityId: match.id, action: 'NOT_ME' } }), 1);
  assert.deepEqual((await s.site.album(s.who, s.album.id)).photos.map((p) => p.id), [s.ids[1]]);
});

dbTest('"não sou eu" num pacote liberado: o item e o arquivo único somem, mesmo depois de o álbum encerrar', async () => {
  const s = await scene(2);
  await s.release();
  const { id } = await s.pkg();
  await s.w.prisma.mediaPhotoPackage.update({ where: { id }, data: { zipKey: `tenants/${s.ch.tenantId}/media/zip/a.zip`, zipBuiltAt: new Date() } });
  await s.w.prisma.mediaPersonMatch.deleteMany({ where: { albumId: s.album.id } });
  assert.deepEqual(await s.site.notMe(s.who, s.album.id, s.ids[0]), { photos: 1 });
  assert.equal((await s.pkg()).zipKey, null);
  await assert.rejects(() => s.site.download(s.who, s.album.id, s.ids[0]), NotFoundException);
});

dbTest('pedido de retirada: a foto sai da oferta de todos, a coordenação é avisada e o autor é a ficha', async () => {
  const s = await scene(2);
  const bia = await s.ch.person({ fullName: 'Bia Lima' });
  await s.ch.link(s.album.id, s.ids[0], bia);
  await s.w.packages.syncAlbum(s.ch.tenantId, s.album.id);
  assert.deepEqual(await s.site.requestRemoval(s.who, s.album.id, s.ids[0], 'Não quero esta.'), { photos: 1 });
  const photo = await s.w.prisma.mediaAlbumPhoto.findUniqueOrThrow({ where: { id: s.ids[0] } });
  assert.deepEqual(
    [photo.excluded, photo.excludeReason, photo.curatedById, photo.curatedByName, photo.removalRequestedById, photo.removalNote],
    [true, 'OTHER', null, 'Pedido de Ana Souza', s.ana, 'Não quero esta.'],
  );
  assert.ok(photo.removalRequestedAt);
  await assert.rejects(async () => s.site.album(await readyIdentity(s.w, s.ch.tenantId, bia), s.album.id), NotFoundException);
  const notices = await s.ch.jobs('SEND_PHOTO_NOTICE');
  assert.deepEqual(notices.filter((n) => n.payload.kind === 'REMOVAL_REQUEST').map((n) => n.payload), [
    { kind: 'REMOVAL_REQUEST', albumId: s.album.id, memberName: 'Ana Souza' },
  ]);
  assert.equal(await s.w.prisma.auditLog.count({ where: { entityId: s.ids[0], action: 'REMOVAL_REQUEST' } }), 1);
});

dbTest('pedido de retirada num pacote liberado também tira a foto dele', async () => {
  const s = await scene(2);
  await s.release();
  assert.deepEqual(await s.site.requestRemoval(s.who, s.album.id, s.ids[0]), { photos: 1 });
  await assert.rejects(() => s.site.download(s.who, s.album.id, s.ids[0]), NotFoundException);
  const photo = await s.w.prisma.mediaAlbumPhoto.findUniqueOrThrow({ where: { id: s.ids[0] } });
  assert.deepEqual([photo.excluded, photo.removalRequestedById], [true, s.ana]);
});

dbTest('pedido de retirada com o álbum encerrado vale para a foto que restou', async () => {
  const s = await scene(2);
  await s.release();
  await s.w.prisma.mediaAlbum.update({ where: { id: s.album.id }, data: { status: 'CLOSED', closesAt: daysAhead(-1) } });
  assert.deepEqual(await s.site.requestRemoval(s.who, s.album.id, s.ids[0]), { photos: 1 });
  assert.ok((await s.w.prisma.mediaAlbumPhoto.findUniqueOrThrow({ where: { id: s.ids[0] } })).removalRequestedAt);
});


dbTest('arquivo único: oferecido responde 403 e não enfileira; liberado enfileira uma vez só e depois entrega o link', async () => {
  const s = await scene();
  await assert.rejects(() => s.site.zip(s.who, s.album.id), codeOf('NOT_RELEASED'));
  assert.equal((await s.ch.jobs('BUILD_PACKAGE_ZIP')).length, 0);
  await s.release();
  assert.deepEqual(await Promise.all([s.site.zip(s.who, s.album.id), s.site.zip(s.who, s.album.id)]), [{ status: 'BUILDING' }, { status: 'BUILDING' }]);
  const { id } = await s.pkg();
  assert.deepEqual((await s.ch.jobs('BUILD_PACKAGE_ZIP')).map((j) => j.payload), [{ packageId: id }]);
  assert.deepEqual((await s.site.album(s.who, s.album.id)).zip, { status: 'BUILDING' });
  const key = `tenants/${s.ch.tenantId}/media/zip/a.zip`;
  await s.w.prisma.mediaPhotoPackage.update({ where: { id }, data: { zipKey: key, zipBuiltAt: new Date() } });
  const out = await s.site.zip(s.who, s.album.id);
  assert.equal(out.status, 'READY');
  assert.ok(out.url);
  assert.deepEqual(s.w.storage.downloads.at(-1), [key, 'fotos-2026-12-14.zip']);
  assert.equal((await s.pkg()).downloads, 1);
});
