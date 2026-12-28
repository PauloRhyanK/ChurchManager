import { Prisma } from '@prisma/client';
import { JOB_DROP_PHOTO_ZIP } from '../../media/photos/offer/photo-offer.constants';

type Tx = Prisma.TransactionClient;

/**
 * Passa Escalas e Células da ficha arquivada para a que fica.
 * Essas tabelas guardam `memberId` sem FK: o que não for movido aqui fica órfão, apontando para a ficha arquivada.
 */
export async function moveScheduleLinks(tx: Tx, tenantId: string, from: string, to: string) {
  const mine = { where: { tenantId, memberId: from } };
  const kept = { where: { tenantId, memberId: to } };
  const data = { memberId: to };

  const roles = new Set((await tx.scaleVolunteerRole.findMany(kept)).map((r) => r.roleId));
  for (const r of await tx.scaleVolunteerRole.findMany(mine)) {
    if (roles.has(r.roleId)) await tx.scaleVolunteerRole.delete({ where: { id: r.id } });
    else await tx.scaleVolunteerRole.update({ where: { id: r.id }, data });
  }

  // Disponibilidade é a grade inteira da pessoa: vale a da ficha que fica; só sem nenhuma vem a da outra.
  if (await tx.scaleAvailability.count(kept)) await tx.scaleAvailability.deleteMany(mine);
  else await tx.scaleAvailability.updateMany({ ...mine, data });
  await tx.scaleBlock.updateMany({ ...mine, data });

  const teamKey = (t: { teamId: string; roleId: string | null }) => `${t.teamId}|${t.roleId}`;
  const teams = new Set((await tx.scaleTeamMember.findMany(kept)).map(teamKey));
  for (const t of await tx.scaleTeamMember.findMany(mine)) {
    if (teams.has(teamKey(t))) await tx.scaleTeamMember.delete({ where: { id: t.id } });
    else await tx.scaleTeamMember.update({ where: { id: t.id }, data });
  }

  const slots = new Map((await tx.scaleVolunteering.findMany(kept)).map((v) => [v.slotId, v]));
  for (const v of await tx.scaleVolunteering.findMany(mine)) {
    const same = slots.get(v.slotId);
    // As duas fichas na mesma vaga: fica a da ficha que permanece, salvo se ela tinha recusado.
    if (same && same.status !== 'DECLINED') {
      await tx.scaleVolunteering.delete({ where: { id: v.id } });
      continue;
    }
    if (same) await tx.scaleVolunteering.delete({ where: { id: same.id } });
    await tx.scaleVolunteering.update({ where: { id: v.id }, data });
  }
  for (const f of ['requestedByMemberId', 'suggestedMemberId', 'replacementMemberId'] as const) {
    await tx.scaleSwapRequest.updateMany({ where: { tenantId, [f]: from }, data: { [f]: to } });
  }
}

export async function moveCellLinks(tx: Tx, tenantId: string, from: string, to: string) {
  const mine = { where: { tenantId, memberId: from } };
  const kept = { where: { tenantId, memberId: to } };
  const data = { memberId: to };

  const leads = new Map((await tx.cellLeader.findMany(kept)).map((l) => [l.cellId, l]));
  for (const l of await tx.cellLeader.findMany(mine)) {
    const same = leads.get(l.cellId);
    if (!same) {
      await tx.cellLeader.update({ where: { id: l.id }, data });
      continue;
    }
    if (l.role === 'LEADER') await tx.cellLeader.update({ where: { id: same.id }, data: { role: 'LEADER' } });
    await tx.cellLeader.delete({ where: { id: l.id } });
  }
  const nodes = new Set((await tx.cellNodeLeader.findMany(kept)).map((n) => n.nodeId));
  for (const n of await tx.cellNodeLeader.findMany(mine)) {
    if (nodes.has(n.nodeId)) await tx.cellNodeLeader.delete({ where: { id: n.id } });
    else await tx.cellNodeLeader.update({ where: { id: n.id }, data });
  }
  const trainees = new Set((await tx.cellTrainee.findMany(kept)).map((t) => t.cellId));
  for (const t of await tx.cellTrainee.findMany(mine)) {
    if (trainees.has(t.cellId)) await tx.cellTrainee.delete({ where: { id: t.id } });
    else await tx.cellTrainee.update({ where: { id: t.id }, data });
  }

  // Uma participação ativa por célula, com a entrada mais antiga; as já encerradas são histórico.
  const active = new Map((await tx.cellParticipant.findMany({ where: { ...kept.where, leftAt: null } })).map((p) => [p.cellId, p]));
  for (const p of await tx.cellParticipant.findMany(mine)) {
    const same = p.leftAt ? undefined : active.get(p.cellId);
    if (!same) {
      await tx.cellParticipant.update({ where: { id: p.id }, data });
      continue;
    }
    if (p.joinedAt < same.joinedAt) await tx.cellParticipant.update({ where: { id: same.id }, data: { joinedAt: p.joinedAt } });
    await tx.cellParticipant.delete({ where: { id: p.id } });
  }
  const attendances = new Map((await tx.cellAttendance.findMany(kept)).map((a) => [a.meetingId, a]));
  for (const a of await tx.cellAttendance.findMany(mine)) {
    const same = attendances.get(a.meetingId);
    if (!same) {
      await tx.cellAttendance.update({ where: { id: a.id }, data });
      continue;
    }
    if (a.present && !same.present) await tx.cellAttendance.update({ where: { id: same.id }, data: { present: true } });
    await tx.cellAttendance.delete({ where: { id: a.id } });
  }

  await tx.cellRoleAssignment.updateMany({ ...mine, data });
  await tx.cell.updateMany({ where: { tenantId, newHostMemberId: from }, data: { newHostMemberId: to } });
  await tx.cellMeeting.updateMany({ where: { tenantId, speakerMemberId: from }, data: { speakerMemberId: to } });
  for (const f of ['memberId', 'consolidatorMemberId', 'supervisorMemberId'] as const) {
    await tx.cellConsolidation.updateMany({ where: { tenantId, [f]: from }, data: { [f]: to } });
  }
}

/**
 * Cadastro do rosto da busca de fotos e ligações com as fotos dos álbuns. Uma pessoa tem um cadastro
 * e uma ligação por foto: vale a da ficha que fica, salvo quando só a outra foi confirmada.
 * Devolve as fotos de referência que sobraram, para quem chama apagar do storage.
 */
export async function movePhotoLinks(tx: Tx, tenantId: string, from: string, to: string): Promise<string[]> {
  const mine = { where: { tenantId, memberId: from } };
  const kept = { where: { tenantId, memberId: to } };
  const data = { memberId: to };

  // Antes das ligações: a busca em curso tranca esta linha, então o que ela gravou já aparece abaixo.
  await tx.$executeRaw`SELECT 1 FROM media_face_enrollments WHERE member_id IN (${from}::uuid, ${to}::uuid) ORDER BY id FOR UPDATE`;
  const matches = new Map((await tx.mediaPersonMatch.findMany(kept)).map((m) => [m.albumPhotoId, m]));
  for (const m of await tx.mediaPersonMatch.findMany(mine)) {
    const same = matches.get(m.albumPhotoId);
    if (same && (same.status === 'CONFIRMED' || m.status !== 'CONFIRMED')) {
      await tx.mediaPersonMatch.delete({ where: { id: m.id } });
      continue;
    }
    if (same) await tx.mediaPersonMatch.delete({ where: { id: same.id } });
    await tx.mediaPersonMatch.update({ where: { id: m.id }, data });
  }

  if ((await tx.mediaFaceEnrollment.count(kept)) === 0) {
    await tx.mediaFaceEnrollment.updateMany({ ...mine, data });
    return [];
  }
  const leftover = await tx.mediaFaceEnrollment.findMany({ ...mine, select: { photoKey: true } });
  await tx.mediaFaceEnrollment.deleteMany(mine);
  return leftover.map((e) => e.photoKey);
}

/**
 * Pacotes de fotos do culto. Uma pessoa tem um por álbum: quando as duas fichas têm, fica o liberado
 * (ou o da ficha que permanece), com as fotos entregues e os pedidos dos dois.
 * O arquivo único dos dois deixa de valer: o worker da mídia o apaga depois do commit.
 */
export async function movePhotoPackages(tx: Tx, tenantId: string, from: string, to: string): Promise<void> {
  const kept = new Map((await tx.mediaPhotoPackage.findMany({ where: { tenantId, memberId: to } })).map((p) => [p.albumId, p]));
  const zips: string[] = [];
  for (const mine of await tx.mediaPhotoPackage.findMany({ where: { tenantId, memberId: from } })) {
    const same = kept.get(mine.albumId);
    if (!same) {
      await tx.mediaPhotoPackage.update({ where: { id: mine.id }, data: { memberId: to } });
      continue;
    }
    const [stay, gone] = mine.status === 'RELEASED' && same.status !== 'RELEASED' ? [mine, same] : [same, mine];
    await tx.mediaPhotoOrder.updateMany({ where: { packageId: gone.id }, data: { packageId: stay.id } });
    const items = await tx.mediaPhotoPackageItem.findMany({ where: { packageId: gone.id }, select: { albumPhotoId: true } });
    await tx.mediaPhotoPackageItem.createMany({
      data: items.map((i) => ({ tenantId, packageId: stay.id, albumPhotoId: i.albumPhotoId })),
      skipDuplicates: true,
    });
    zips.push(...[stay.zipKey, gone.zipKey].filter((k): k is string => !!k));
    await tx.mediaPhotoPackage.delete({ where: { id: gone.id } });
    await tx.mediaPhotoPackage.update({ where: { id: stay.id }, data: { memberId: to, zipKey: null, zipBuiltAt: null } });
  }
  if (zips.length === 0) return;
  await tx.mediaJob.createMany({ data: zips.map((key) => ({ tenantId, type: JOB_DROP_PHOTO_ZIP, payload: { key } })) });
}
