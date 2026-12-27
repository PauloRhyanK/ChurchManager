import assert from 'node:assert/strict';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { fakeImage } from '../faces/engine/fake-face-engine';
import { bornYearsAgo, dbTest, hoursAgo, offerChurch, offerWorld, readyIdentity } from '../offer/testing';
import { FaceEnrollmentReviewService } from './face-enrollment-review.service';
import { SiteEnrollmentService } from './site-enrollment.service';

type Failure = { getStatus(): number; getResponse(): { code?: string; message?: string } };
const fails = (status: number, code?: string) => (e: Failure) => {
  assert.equal(e.getStatus(), status);
  if (code) assert.equal(e.getResponse().code, code);
  return true;
};
const face = () => fakeImage([{ person: 'ana' }]);
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function scene(person: object = {}) {
  const w = offerWorld();
  const deps = [w.references, w.enrollments, w.memberSettings, w.consents, w.purge, w.audit] as const;
  const site = new SiteEnrollmentService(w.prisma, w.gate, ...deps);
  const siteOff = new SiteEnrollmentService(w.prisma, w.gateOff, ...deps);
  const review = new FaceEnrollmentReviewService(w.prisma, w.enrollments, w.recognition, w.notices, w.uploads, w.consents, w.purge, w.audit);
  const ch = await offerChurch(w);
  const ana = await ch.person({ fullName: 'Ana Souza', ...person });
  const who = await readyIdentity(w, ch.tenantId, ana);
  const row = () => w.prisma.mediaFaceEnrollment.findUnique({ where: { memberId: ana } });
  const consents = () => w.prisma.memberConsent.findMany({ where: { memberId: ana, purpose: 'PHOTO_SEARCH' }, orderBy: { createdAt: 'asc' } });
  const refs = () => [...w.storage.objects.keys()].filter((k) => k.includes('/face-ref/'));
  const create = (over: object = {}) => site.create(who, { termVersion: '1', file: face(), ...over });
  /** Álbum com índice vivo no motor. */
  const indexed = async () => {
    const album = await ch.album({ status: 'READY' });
    await w.prisma.mediaAlbumRecognition.create({
      data: { tenantId: ch.tenantId, albumId: album.id, engine: 'fake', status: 'DONE', collectionId: `cm-fake-${album.id}`, startedAt: hoursAgo(1), indexExpiresAt: new Date(Date.now() + 86_400_000) },
    });
    return album.id;
  };
  return { w, ch, ana, who, site, siteOff, review, row, consents, refs, create, indexed };
}

dbTest('cadastro pelo site espera conferência, com consentimento da própria pessoa, e não gera busca', async () => {
  const s = await scene();
  await s.indexed();
  assert.deepEqual(await s.site.view(s.ch.tenantId, s.ana), { status: 'NONE', rejectReason: null, updatedAt: null });
  const { enrollment } = await s.create();
  assert.equal(enrollment.status, 'PENDING_REVIEW');
  const row = (await s.row())!;
  const [consent] = await s.consents();
  assert.deepEqual([row.source, row.status, row.consentId, row.declaredBirthDate, row.capturedById], ['SITE', 'PENDING_REVIEW', consent.id, null, null]);
  assert.deepEqual([consent.method, consent.termVersion], ['SELF_SERVICE', '1']);
  assert.equal((await s.ch.jobs('MATCH_MEMBER_ALBUM')).length, 0);
  assert.deepEqual(s.refs(), [row.photoKey]);
  assert.equal((await s.ch.jobs('DROP_FACE_REF')).length, 0);
  assert.equal(await s.w.prisma.auditLog.count({ where: { entityId: row.id, action: 'CREATE' } }), 1);
});

dbTest('sem data de nascimento, menor de 18, termo trocado, motor desligado e cadastro repetido: nada é gravado', async () => {
  const s = await scene({ birthDate: null });
  await assert.rejects(() => s.create(), fails(422, 'BIRTH_DATE_REQUIRED'));
  await assert.rejects(() => s.create({ birthDate: iso(bornYearsAgo(16)) }), fails(422, 'MINOR'));
  await assert.rejects(() => s.create({ birthDate: iso(bornYearsAgo(30)), termVersion: '0' }), fails(409, 'TERM_CHANGED'));
  await assert.rejects(() => s.siteOff.create(s.who, { termVersion: '1', birthDate: iso(bornYearsAgo(30)), file: face() }), ServiceUnavailableException);
  const child = await scene({ birthDate: bornYearsAgo(12) });
  // A ficha manda: a data digitada não faz ninguém maior.
  await assert.rejects(() => child.create({ birthDate: iso(bornYearsAgo(30)) }), fails(422, 'MINOR'));
  for (const x of [s, child]) assert.deepEqual([x.refs().length, await x.row(), (await x.consents()).length], [0, null, 0]);

  await s.create({ birthDate: iso(bornYearsAgo(30)) });
  assert.equal(iso((await s.row())!.declaredBirthDate!), iso(bornYearsAgo(30)));
  assert.equal((await s.w.prisma.member.findUniqueOrThrow({ where: { id: s.ana } })).birthDate, null);
  await assert.rejects(() => s.create({ birthDate: iso(bornYearsAgo(30)) }), fails(409, 'ALREADY_ENROLLED'));
  assert.equal(s.refs().length, 1);
});

dbTest('foto que não serve: 422 com o motivo, sem consentimento nem arquivo', async () => {
  const s = await scene();
  await assert.rejects(() => s.create({ file: fakeImage([]) }), (e: Failure) => {
    assert.deepEqual(e.getResponse(), { code: 'PHOTO_REJECTED', message: 'Não encontramos um rosto na foto.' });
    return fails(422)(e);
  });
  await assert.rejects(() => s.create({ file: fakeImage([{ person: 'a' }, { person: 'b' }]) }), fails(422, 'PHOTO_REJECTED'));
  await assert.rejects(() => s.create({ file: undefined }), fails(422, 'PHOTO_REJECTED'));
  assert.deepEqual([s.refs().length, (await s.consents()).length], [0, 0]);
});

dbTest('dois envios ao mesmo tempo: um cadastro, um consentimento e uma foto', async () => {
  const s = await scene();
  const out = await Promise.allSettled([s.create(), s.create()]);
  assert.equal(out.filter((o) => o.status === 'fulfilled').length, 1);
  assert.deepEqual([s.refs().length, (await s.consents()).length], [1, 1]);
});

dbTest('aprovar: ativo, com quem conferiu, e uma busca por álbum com índice vivo; de novo responde 409', async () => {
  const s = await scene();
  const albums = [await s.indexed(), await s.indexed()];
  await s.create();
  const { id } = (await s.row())!;
  await s.review.approve(s.ch.coordinator, id);
  const row = (await s.row())!;
  assert.deepEqual([row.status, row.reviewedById, row.reviewedByName, !!row.reviewedAt], ['ACTIVE', s.ch.userId, 'Pessoa Fictícia', true]);
  assert.deepEqual((await s.ch.jobs('MATCH_MEMBER_ALBUM')).map((j) => j.payload.albumId).sort(), albums.sort());
  assert.equal(await s.w.prisma.auditLog.count({ where: { entityId: id, action: 'APPROVE' } }), 1);
  await assert.rejects(() => s.review.approve(s.ch.coordinator, id), ConflictException);
  await assert.rejects(() => s.review.reject(s.ch.coordinator, id, 'Foto escura'), ConflictException);
});

dbTest('aprovar confere de novo a idade e o consentimento; cadastro de outra igreja não existe', async () => {
  const s = await scene();
  await s.create();
  const { id } = (await s.row())!;
  const other = await offerChurch(s.w);
  await assert.rejects(() => s.review.approve(other.coordinator, id), fails(404));
  await s.w.prisma.member.update({ where: { id: s.ana }, data: { birthDate: bornYearsAgo(15) } });
  await assert.rejects(() => s.review.approve(s.ch.coordinator, id), fails(422));
  assert.equal((await s.row())!.status, 'PENDING_REVIEW');
});

dbTest('recusar: motivo, e-mail na fila e nenhuma busca; a pessoa manda outra foto sem novo termo, e a antiga é apagada', async () => {
  const s = await scene();
  await s.create();
  const before = (await s.row())!;
  await s.review.reject(s.ch.photosTeam, before.id, 'Foto escura');
  assert.deepEqual((await s.site.view(s.ch.tenantId, s.ana)).rejectReason, 'Foto escura');
  assert.deepEqual((await s.ch.jobs('SEND_PHOTO_NOTICE')).map((j) => j.payload), [{ kind: 'ENROLLMENT_REJECTED', memberId: s.ana, reason: 'Foto escura' }]);
  assert.equal(await s.w.prisma.auditLog.count({ where: { entityId: before.id, action: 'REJECT' } }), 1);

  assert.deepEqual((await s.create()).enrollment.rejectReason, null);
  const after = (await s.row())!;
  assert.deepEqual([after.id, after.status, after.reviewedAt, (await s.consents()).length], [before.id, 'PENDING_REVIEW', null, 1]);
  assert.notEqual(after.photoKey, before.photoKey);
  const [drop] = await s.ch.jobs('DROP_FACE_REF');
  assert.deepEqual(drop.payload, { photoKey: before.photoKey });
  await s.w.references.dropIfUnused(s.ch.tenantId, before.photoKey);
  assert.deepEqual(s.refs(), [after.photoKey]);
});

dbTest('sair: apaga a foto, o cadastro, as ligações do motor e o pacote vazio, e cancela o PIX pendente; repetir responde NONE', async () => {
  const s = await scene();
  await s.create();
  const album = await s.ch.album();
  const paid = await s.ch.album();
  for (const a of [album, paid]) await s.ch.link(a.id, await s.ch.photo(a.id), s.ana, 'CONFIRMED', 'ENGINE');
  for (const a of [album, paid]) await s.w.packages.syncAlbum(s.ch.tenantId, a.id);
  const pkg = (albumId: string) => s.w.prisma.mediaPhotoPackage.findUnique({ where: { albumId_memberId: { albumId, memberId: s.ana } } });
  const order = await s.w.orders.create({ ...s.who, member: { ...s.who.member, cpf: '52998224725' } }, album.id, { amountCents: 2000, idempotencyKey: `k-${album.id}` });
  await s.w.prisma.$transaction(async (tx) => s.w.packages.release(tx, (await pkg(paid.id))!.id, { reason: 'COURTESY' }));

  assert.deepEqual((await s.site.remove(s.who)).enrollment, { status: 'NONE', rejectReason: null, updatedAt: null });
  assert.deepEqual([s.refs().length, await s.row(), (await s.consents())[0].revokedAt !== null], [0, null, true]);
  assert.equal(await s.w.prisma.mediaPersonMatch.count({ where: { memberId: s.ana } }), 0);
  assert.equal((await pkg(album.id))!.status, 'EXPIRED');
  assert.equal((await s.w.prisma.mediaPhotoOrder.findUniqueOrThrow({ where: { id: order.orderId } })).status, 'CANCELED');
  // O que já foi entregue continua sendo da pessoa.
  assert.equal((await pkg(paid.id))!.status, 'RELEASED');
  assert.equal((await s.site.remove(s.who)).enrollment.status, 'NONE');
});

dbTest('sair com o storage fora do ar: responde 503 e o consentimento continua valendo', async () => {
  const s = await scene();
  await s.create();
  s.w.storage.failDelete = true;
  await assert.rejects(() => s.site.remove(s.who), fails(503, 'NOT_COMPLETED'));
  assert.equal((await s.consents())[0].revokedAt, null);
  assert.ok(await s.row());
});

dbTest('recusado há mais de 30 dias e não refeito some, com o consentimento; o recente fica', async () => {
  const old = await scene();
  await old.create();
  await old.review.reject(old.ch.coordinator, (await old.row())!.id, 'Foto escura');
  await old.review.purgeRejected();
  assert.ok(await old.row());
  await old.w.prisma.mediaFaceEnrollment.update({ where: { memberId: old.ana }, data: { reviewedAt: hoursAgo(24 * 31) } });
  await old.review.purgeRejected();
  assert.deepEqual([await old.row(), old.refs().length, (await old.consents())[0].revokedAt !== null], [null, 0, true]);
});

dbTest('aviso de cadastros a conferir: um por hora no máximo, e só quando chegou cadastro novo', async () => {
  const s = await scene();
  const pending = async () => (await s.ch.jobs('SEND_PHOTO_NOTICE')).filter((j) => j.payload.kind === 'ENROLLMENTS_PENDING');
  await s.review.notifyPending();
  assert.equal((await pending()).length, 0);
  await s.create();
  await s.review.notifyPending();
  await s.review.notifyPending();
  assert.deepEqual((await pending()).map((j) => j.payload), [{ kind: 'ENROLLMENTS_PENDING', count: 1 }]);
  await s.w.prisma.mediaJob.update({ where: { id: (await pending())[0].id }, data: { createdAt: hoursAgo(2) } });
  await s.w.prisma.mediaFaceEnrollment.update({ where: { memberId: s.ana }, data: { updatedAt: hoursAgo(3) } });
  await s.review.notifyPending();
  assert.equal((await pending()).length, 1, 'o mesmo cadastro não avisa de novo');
  const bia = await readyIdentity(s.w, s.ch.tenantId, await s.ch.person({ fullName: 'Bia Lima' }));
  await s.site.create(bia, { termVersion: '1', file: face() });
  await s.review.notifyPending();
  assert.deepEqual((await pending()).map((j) => j.payload.count).sort(), [1, 2]);
});
