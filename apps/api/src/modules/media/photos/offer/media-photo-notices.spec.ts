import assert from 'node:assert/strict';
import type { MediaJob } from '@prisma/client';
import { ALBUM_TX } from '../photos.constants';
import type { PhotoNotice } from './media-photo-notices.service';
import { dbTest, offerChurch, offerWorld } from './testing';

const setup = async () => {
  const w = offerWorld();
  const ch = await offerChurch(w);
  const { id: albumId } = await ch.album();
  const memberId = await ch.person({ fullName: 'Ana Souza', email: 'ana@exemplo.test' });
  await ch.link(albumId, await ch.photo(albumId), memberId);
  await w.packages.syncAlbum(ch.tenantId, albumId);
  const pkg = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { memberId } });
  const send = (notice: PhotoNotice) => w.notices.handle({ tenantId: ch.tenantId, payload: notice } as unknown as MediaJob);
  return { w, ch, albumId, memberId, pkg, send };
};

dbTest('quem é avisado: PHOTO_SEARCH ativo, ou COMMUNICATION ativo para quem só foi marcado à mão', async () => {
  const { w, ch, memberId } = await setup();
  const can = () => w.notices.canNotify(ch.tenantId, memberId);
  assert.equal(await can(), false);
  const id = await ch.consent(memberId, 'COMMUNICATION');
  assert.equal(await can(), true);
  await w.prisma.memberConsent.update({ where: { id }, data: { revokedAt: new Date() } });
  assert.equal(await can(), false);
  await ch.consent(memberId, 'PHOTO_SEARCH');
  assert.equal(await can(), true);
});

dbTest('oferta: vai para o e-mail da ficha com o link do álbum no site e marca noticeSentAt; sem autorização, não vai', async () => {
  const { w, ch, albumId, memberId, pkg, send } = await setup();
  await send({ kind: 'OFFER', packageId: pkg.id });
  assert.equal(w.mails.length, 0);
  await ch.consent(memberId, 'PHOTO_SEARCH');
  await send({ kind: 'OFFER', packageId: pkg.id });
  assert.deepEqual(w.mails.map((m) => [m.to, m.subject]), [['ana@exemplo.test', 'Encontramos fotos suas — Culto de domingo']]);
  assert.ok(w.mails[0].text!.includes(`https://${ch.slug}.exemplo.test/membros/fotos/${albumId}`));
  assert.ok(!/<img|storage\.exemplo/.test(w.mails[0].html));
  assert.ok((await w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { id: pkg.id } })).noticeSentAt);
});

dbTest('liberação paga avisa mesmo sem consentimento de comunicação; cortesia segue a regra', async () => {
  for (const [reason, sent] of [['PAID', 1], ['COURTESY', 0]] as const) {
    const { w, pkg, send } = await setup();
    await w.prisma.$transaction((tx) => w.packages.release(tx, pkg.id, { reason }), ALBUM_TX);
    await send({ kind: 'RELEASED', packageId: pkg.id });
    assert.equal(w.mails.length, sent, reason);
  }
});

dbTest('e-mail fora do ar: o job falha para tentar de novo e noticeSentAt fica vazio', async () => {
  const { w, ch, memberId, pkg, send } = await setup();
  await ch.consent(memberId, 'PHOTO_SEARCH');
  w.mailer.down = true;
  await assert.rejects(() => send({ kind: 'OFFER', packageId: pkg.id }));
  assert.equal((await w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { id: pkg.id } })).noticeSentAt, null);
});

dbTest('avisos da equipe vão para os e-mails das configurações, com o link do painel', async () => {
  const { w, ch, albumId, pkg, send } = await setup();
  const { id: settingsId } = await w.settings.get(ch.tenantId);
  await w.prisma.mediaPhotoSettings.update({ where: { id: settingsId }, data: { notifyEmails: ['um@exemplo.test', 'dois@exemplo.test'] } });
  const order = await w.prisma.mediaPhotoOrder.create({ data: { tenantId: ch.tenantId, packageId: pkg.id, amountCents: 2550, idempotencyKey: 'chave-0001' } });
  await send({ kind: 'REMOVAL_REQUEST', albumId, memberName: 'Ana Souza' });
  await send({ kind: 'PAYMENT_TO_REFUND', orderId: order.id, why: 'DUPLICATE' });
  await send({ kind: 'ENROLLMENTS_PENDING', count: 3 });
  assert.deepEqual(w.mails.map((m) => m.to), ['um@exemplo.test', 'dois@exemplo.test', 'um@exemplo.test', 'dois@exemplo.test', 'um@exemplo.test', 'dois@exemplo.test']);
  assert.ok(w.mails[0].text!.includes(`https://painel.exemplo.test/midia/fotos/${albumId}`));
  assert.match(w.mails[2].text!, /R\$\s25,50 de Ana Souza/);
  assert.match(w.mails[4].text!, /3 cadastros/);
});

dbTest('igreja sem e-mail da equipe: o aviso não sai, mas o motivo fica no registro', async () => {
  const { w, albumId, send } = await setup();
  const warned: string[] = [];
  (w.notices as unknown as { logger: { warn: (m: string) => void } }).logger.warn = (m) => void warned.push(m);
  await send({ kind: 'REMOVAL_REQUEST', albumId, memberName: 'Ana' });
  assert.equal(w.mails.length, 0);
  assert.match(warned.join(), /REMOVAL_REQUEST.*nenhum e-mail/);
});
