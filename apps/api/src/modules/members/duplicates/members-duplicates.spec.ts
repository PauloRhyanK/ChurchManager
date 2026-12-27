import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type Church, type Ctx, dbTest, newChurch, newMember, services } from '../../../testing/gestao-db';
import { newLedger, newScale } from '../../../testing/gestao-fixtures';

async function pair(c: Ctx, ch: Church) {
  const stay = await newMember(c, ch.tenantId, { fullName: 'Ana Exemplo', birthDate: new Date('1990-01-01') });
  const gone = await newMember(c, ch.tenantId, { fullName: 'Ana Exemplo da Silva', birthDate: new Date('1990-01-01'), phone: '11900000000' });
  const [a, b] = [stay.id, gone.id].sort();
  const cand = await c.prisma.memberDuplicateCandidate.create({ data: { tenantId: ch.tenantId, memberAId: a, memberBId: b, score: 90, reason: 'teste' } });
  return { stay: stay.id, gone: gone.id, merge: () => c.duplicates.merge(ch.tenantId, { id: ch.userId }, cand.id, { survivorId: stay.id }) };
}

dbTest('mesclar leva o financeiro para a ficha que fica e arquiva a outra', async () => {
  const c = services();
  const ch = await newChurch(c);
  const l = await newLedger(c, ch);
  const p = await pair(c, ch);
  await l.income(5_000, '2026-11-01', { memberId: p.gone });
  await p.merge();
  assert.equal((await c.tithes.statement(ch.tenantId, p.stay, 2026)).totalCents, 5_000);
  const [s, g] = await Promise.all([p.stay, p.gone].map((id) => c.prisma.member.findUniqueOrThrow({ where: { id } })));
  assert.equal(s.phone, '11900000000');
  assert.ok(g.archivedAt && !s.archivedAt);
  await assert.rejects(p.merge(), /já foi resolvido/);
});

dbTest('mesclar leva funções, disponibilidade, bloqueios, equipes, escalas e trocas', async () => {
  const c = services();
  const ch = await newChurch(c);
  const t = ch.tenantId;
  const p = await pair(c, ch);
  const s = await newScale(c, ch, { roles: ['Som', 'Luz', 'Foto'], max: 3 });
  await s.volunteer(p.stay, 'Som');
  await s.volunteer(p.gone, 'Som'); // repetida: fica uma
  await s.volunteer(p.gone, 'Luz');
  await c.prisma.scaleAvailability.createMany({ data: [p.stay, p.gone].map((memberId) => ({ tenantId: t, memberId, weekday: 0, period: 'EVENING' as const })) });
  await c.prisma.scaleBlock.create({ data: { tenantId: t, memberId: p.gone, startsAt: new Date('2027-01-01'), endsAt: new Date('2027-01-10') } });
  const team = await c.prisma.scaleTeam.create({ data: { tenantId: t, ministryId: s.ministryId, name: 'Equipe A' } });
  await c.prisma.scaleTeamMember.create({ data: { tenantId: t, teamId: team.id, memberId: p.gone, roleId: s.roleIds.Luz } });
  await s.schedule(p.stay, 'Som');
  await s.schedule(p.gone, 'Som');
  const v = await s.schedule(p.gone, 'Luz', 'SWAP_REQUESTED');
  await c.prisma.scaleSwapRequest.create({ data: { tenantId: t, volunteeringId: v.id, requestedByMemberId: p.gone, suggestedMemberId: p.gone } });
  await p.merge();

  const of = (memberId: string) => ({ where: { tenantId: t, memberId } });
  assert.deepEqual((await c.prisma.scaleVolunteerRole.findMany({ ...of(p.stay), include: { role: true } })).map((r) => r.role.name).sort(), ['Luz', 'Som']);
  assert.equal(await c.prisma.scaleAvailability.count(of(p.stay)), 1);
  assert.equal(await c.prisma.scaleBlock.count(of(p.stay)), 1);
  assert.equal(await c.prisma.scaleTeamMember.count(of(p.stay)), 1);
  assert.equal(await c.prisma.scaleVolunteering.count(of(p.stay)), 2);
  const swap = await c.prisma.scaleSwapRequest.findFirstOrThrow({ where: { tenantId: t } });
  assert.deepEqual([swap.requestedByMemberId, swap.suggestedMemberId], [p.stay, p.stay]);
  for (const n of [
    c.prisma.scaleVolunteerRole.count(of(p.gone)), c.prisma.scaleAvailability.count(of(p.gone)), c.prisma.scaleTeamMember.count(of(p.gone)), c.prisma.scaleVolunteering.count(of(p.gone)),
  ]) assert.equal(await n, 0);
});

dbTest('mesclar leva liderança, participação, presença e consolidação de células', async () => {
  const c = services();
  const ch = await newChurch(c);
  const t = ch.tenantId;
  const p = await pair(c, ch);
  const cell = (name: string) => c.prisma.cell.create({ data: { tenantId: t, name } });
  const [a, b] = [await cell('Esperança'), await cell('Vida')];
  await c.prisma.cellLeader.create({ data: { tenantId: t, cellId: b.id, memberId: p.gone, role: 'LEADER' } });
  await c.prisma.cellTrainee.create({ data: { tenantId: t, cellId: a.id, memberId: p.gone } });
  await c.prisma.cellParticipant.createMany({ data: [
    { tenantId: t, cellId: a.id, memberId: p.stay, joinedAt: new Date('2026-03-01') },
    { tenantId: t, cellId: a.id, memberId: p.gone, joinedAt: new Date('2026-01-01') },
    { tenantId: t, cellId: b.id, memberId: p.gone },
  ] });
  const meet = (cellId: string, date: string) => c.prisma.cellMeeting.create({ data: { tenantId: t, cellId, date: new Date(date), speakerMemberId: p.gone } });
  const [m1, m2] = [await meet(a.id, '2026-11-01'), await meet(a.id, '2026-11-08')];
  await c.prisma.cellAttendance.createMany({ data: [
    { tenantId: t, meetingId: m1.id, memberId: p.stay, present: false },
    { tenantId: t, meetingId: m1.id, memberId: p.gone, present: true },
    { tenantId: t, meetingId: m2.id, memberId: p.gone, present: true },
  ] });
  await c.prisma.cellConsolidation.create({ data: { tenantId: t, cellId: a.id, memberId: p.gone, consolidatorMemberId: p.gone, decisionDate: new Date('2026-11-01') } });
  await p.merge();

  const of = (memberId: string) => ({ where: { tenantId: t, memberId } });
  assert.equal(await c.prisma.cellLeader.count(of(p.stay)), 1);
  assert.equal(await c.prisma.cellTrainee.count(of(p.stay)), 1);
  const parts = await c.prisma.cellParticipant.findMany({ where: { tenantId: t, memberId: p.stay, leftAt: null } });
  assert.deepEqual(parts.map((x) => x.cellId).sort(), [a.id, b.id].sort(), 'uma participação ativa por célula');
  assert.equal(parts.find((x) => x.cellId === a.id)?.joinedAt.toISOString().slice(0, 10), '2026-01-01');
  const att = await c.prisma.cellAttendance.findMany(of(p.stay));
  assert.deepEqual(att.map((x) => x.present), [true, true]);
  const cons = await c.prisma.cellConsolidation.findFirstOrThrow({ where: { tenantId: t } });
  assert.deepEqual([cons.memberId, cons.consolidatorMemberId], [p.stay, p.stay]);
  assert.equal(await c.prisma.cellMeeting.count({ where: { tenantId: t, speakerMemberId: p.stay } }), 2);
});

dbTest('mesclar duas fichas com rosto cadastrado não deixa biometria na ficha arquivada', async () => {
  const c = services();
  const ch = await newChurch(c);
  const p = await pair(c, ch);
  const actor = { id: ch.userId };
  const v = Array.from({ length: 64 }, () => 0.1);
  for (const id of [p.stay, p.gone]) {
    await c.face.grantConsent(ch.tenantId, actor, id, { method: 'IN_PERSON' }, undefined);
    await c.face.enroll(ch.tenantId, actor, id, { modelName: 'm', modelVersion: '1', embeddings: JSON.stringify([v, v, v]) }, [1, 2, 3].map((n) => ({ buffer: Buffer.from([n]) })));
  }
  await p.merge();
  assert.equal(await c.prisma.memberFaceProfile.count({ where: { memberId: p.gone } }), 0);
  assert.equal(await c.prisma.memberFaceProfile.count({ where: { memberId: p.stay } }), 1);
  assert.equal([...c.storage.objects.keys()].filter((k) => k.startsWith(`${ch.tenantId}/members/face/`)).length, 3);
});

dbTest('um par de outra igreja não pode ser visto, dispensado nem mesclado', async () => {
  const c = services();
  const ch = await newChurch(c);
  await pair(c, ch);
  const cand = await c.prisma.memberDuplicateCandidate.findFirstOrThrow({ where: { tenantId: ch.tenantId } });
  const o = await newChurch(c);
  await assert.rejects(c.duplicates.detail(o.tenantId, cand.id), /não encontrado/);
  await assert.rejects(c.duplicates.dismiss(o.tenantId, { id: o.userId }, cand.id), /não encontrado/);
  await assert.rejects(c.duplicates.merge(o.tenantId, { id: o.userId }, cand.id, { survivorId: cand.memberAId }), /não encontrado/);
});

dbTest('mesclar leva o rosto da busca de fotos e as ligações; se as duas têm, a foto da que sai é apagada', async () => {
  const c = services();
  const ch = await newChurch(c);
  const t = ch.tenantId;
  const album = await c.prisma.mediaAlbum.create({ data: { tenantId: t, title: 'Álbum exemplo', date: new Date('2026-12-06') } });
  const photo = async () => {
    const asset = await c.prisma.mediaAsset.create({
      data: { tenantId: t, title: 'foto', kind: 'PHOTO', source: 'ALBUM', originalName: 'foto.jpg', contentType: 'image/jpeg', sizeBytes: 1, storageKey: `x/${randomUUID()}`, status: 'ACTIVE' },
    });
    return (await c.prisma.mediaAlbumPhoto.create({ data: { tenantId: t, albumId: album.id, assetId: asset.id } })).id;
  };
  const [p1, p2] = [await photo(), await photo()];
  const enroll = (memberId: string, photoKey: string) =>
    c.prisma.mediaFaceEnrollment.create({ data: { tenantId: t, memberId, consentId: ch.userId, source: 'PANEL', status: 'ACTIVE', photoKey } });
  const match = (memberId: string, albumPhotoId: string, status: 'PENDING' | 'CONFIRMED') =>
    c.prisma.mediaPersonMatch.create({ data: { tenantId: t, albumId: album.id, albumPhotoId, memberId, source: 'ENGINE', status } });

  const one = await pair(c, ch);
  await enroll(one.gone, 'so-da-que-sai');
  await match(one.stay, p1, 'PENDING');
  await match(one.gone, p1, 'CONFIRMED');
  await match(one.gone, p2, 'PENDING');
  await one.merge();
  assert.equal((await c.prisma.mediaFaceEnrollment.findUniqueOrThrow({ where: { memberId: one.stay } })).photoKey, 'so-da-que-sai');
  const left = await c.prisma.mediaPersonMatch.findMany({ where: { tenantId: t }, select: { memberId: true, albumPhotoId: true, status: true } });
  const byPhoto = new Map(left.map((m) => [m.albumPhotoId, [m.memberId, m.status]]));
  assert.deepEqual([left.length, byPhoto.get(p1), byPhoto.get(p2)], [2, [one.stay, 'CONFIRMED'], [one.stay, 'PENDING']]);

  const both = await pair(c, ch);
  await enroll(both.stay, 'fica');
  await enroll(both.gone, 'sai');
  await both.merge();
  const kept = await c.prisma.mediaFaceEnrollment.findMany({ where: { memberId: { in: [both.stay, both.gone] } } });
  assert.deepEqual(kept.map((e) => [e.memberId, e.photoKey]), [[both.stay, 'fica']]);
  assert.ok(c.storage.deleted.includes('sai') && !c.storage.deleted.includes('fica'));
});

dbTest('mesclar leva os pacotes de fotos: no mesmo álbum fica um só, liberado se um deles era, com itens e pedidos dos dois', async () => {
  const c = services();
  const ch = await newChurch(c);
  const t = ch.tenantId;
  const p = await pair(c, ch);
  const album = async () => (await c.prisma.mediaAlbum.create({ data: { tenantId: t, title: 'Álbum exemplo', date: new Date('2026-12-06') } })).id;
  const [only, both] = [await album(), await album()];
  const asset = await c.prisma.mediaAsset.create({
    data: { tenantId: t, title: 'foto', kind: 'PHOTO', source: 'ALBUM', originalName: 'foto.jpg', contentType: 'image/jpeg', sizeBytes: 1, storageKey: `x/${randomUUID()}`, status: 'ACTIVE' },
  });
  const photo = await c.prisma.mediaAlbumPhoto.create({ data: { tenantId: t, albumId: both, assetId: asset.id } });
  const pkg = (memberId: string, albumId: string, data = {}) => c.prisma.mediaPhotoPackage.create({ data: { tenantId: t, memberId, albumId, ...data } });
  await pkg(p.gone, only);
  await pkg(p.stay, both);
  const paid = await pkg(p.gone, both, { status: 'RELEASED', releaseReason: 'PAID', releasedAt: new Date(), downloadUntil: new Date('2027-12-01') });
  await c.prisma.mediaPhotoPackageItem.create({ data: { tenantId: t, packageId: paid.id, albumPhotoId: photo.id } });
  await c.prisma.mediaPhotoOrder.create({ data: { tenantId: t, packageId: paid.id, amountCents: 2000, idempotencyKey: 'chave-0001', status: 'CONFIRMED' } });
  await p.merge();
  const rows = await c.prisma.mediaPhotoPackage.findMany({ where: { tenantId: t }, include: { items: true, orders: true } });
  assert.deepEqual(rows.map((r) => [r.memberId, r.albumId === both ? r.status : 'só da outra']).sort(), [[p.stay, 'RELEASED'], [p.stay, 'só da outra']].sort());
  const kept = rows.find((r) => r.albumId === both)!;
  assert.deepEqual([kept.items.length, kept.orders.length, kept.releaseReason], [1, 1, 'PAID']);
});
