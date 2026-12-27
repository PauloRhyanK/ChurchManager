import assert from 'node:assert/strict';
import { type Church, type Ctx, dbTest, newChurch, newMember, services } from '../../testing/gestao-db';
import { newScale } from '../../testing/gestao-fixtures';

const faceEvents = (c: Ctx, ch: Church, memberId: string) =>
  c.prisma.memberTimelineEvent.findMany({ where: { tenantId: ch.tenantId, memberId, kind: 'FACE_MATCHED' } });

dbTest('check-in pelo rosto marca a presença e registra o uso uma única vez, mesmo com duas funções', async () => {
  const c = services();
  const ch = await newChurch(c);
  const ana = await newMember(c, ch.tenantId);
  const s = await newScale(c, ch, { roles: ['Recepção', 'Som'] });
  await s.schedule(ana.id, 'Recepção', 'CONFIRMED');
  await s.schedule(ana.id, 'Som', 'PENDING');

  await c.checkin.byMember(ch.tenantId, ch.userId, s.eventId, ana.id, { score: 0.83, confirmed: false });
  await c.checkin.byMember(ch.tenantId, ch.userId, s.eventId, ana.id, { score: 0.85, confirmed: false });

  const list = await c.checkin.list(ch.tenantId, s.eventId);
  assert.deepEqual(list.items.map((i) => i.status), ['PRESENT', 'PRESENT']);
  const uses = await faceEvents(c, ch, ana.id);
  assert.equal(uses.length, 1);
  const meta = uses[0].meta as Record<string, unknown>;
  assert.equal(meta.context, 'SCHEDULE_CHECKIN');
  assert.equal(meta.contextId, s.eventId);
  assert.equal(meta.score, 0.83);
});

dbTest('quem não está escalado, recusou ou é de outra igreja não entra pelo rosto e nada é registrado', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await newScale(c, ch, { roles: ['Som'], max: 5 });
  const fora = await newMember(c, ch.tenantId);
  const recusou = await newMember(c, ch.tenantId);
  await s.schedule(recusou.id, 'Som', 'DECLINED');
  const outra = await newChurch(c);
  const escalado = await newMember(c, ch.tenantId);
  await s.schedule(escalado.id, 'Som', 'CONFIRMED');

  for (const m of [fora, recusou]) {
    await assert.rejects(c.checkin.byMember(ch.tenantId, ch.userId, s.eventId, m.id, { score: 0.9, confirmed: false }), /não está escalada/);
    assert.equal((await faceEvents(c, ch, m.id)).length, 0);
  }
  await assert.rejects(c.checkin.byMember(outra.tenantId, outra.userId, s.eventId, escalado.id, { score: 0.9, confirmed: false }), /não está escalada/);
});

dbTest('presença marcada à mão não vira uso de reconhecimento facial', async () => {
  const c = services();
  const ch = await newChurch(c);
  const ana = await newMember(c, ch.tenantId);
  const s = await newScale(c, ch, { roles: ['Som'] });
  const v = await s.schedule(ana.id, 'Som', 'CONFIRMED');
  await c.checkin.mark(ch.tenantId, ch.userId, v.id, 'in');
  assert.equal((await faceEvents(c, ch, ana.id)).length, 0);
});
