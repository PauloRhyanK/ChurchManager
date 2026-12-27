import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mailer } from '../../mail/mailer';
import { approvalWorld } from './testing/approval-world';

const STEP = 's1';

function makeDeps(seed: { mailFails?: boolean; approverEmail?: string | null; approverType?: string; notifyEmails?: string[] }) {
  const mailer: Mailer = { send: async () => Promise.reject(new Error('fora do ar')) };
  const w = approvalWorld(seed.mailFails ? { mailer } : {});
  w.setSettings({ notifyEmails: seed.notifyEmails ?? [] });
  w.task('t1', { assigneeId: 'u1', status: 'IN_APPROVAL' });
  w.add('mediaDeliverable', { id: 'v1', taskId: 't1', version: 1, sentForApprovalAt: new Date() });
  w.add('mediaApprovalStep', {
    id: STEP,
    deliverableId: 'v1',
    stepOrder: 1,
    approverType: seed.approverType ?? 'REQUESTER',
    approverName: 'Marcos Silva',
    approverEmail: seed.approverEmail === undefined ? 'marcos@exemplo.com' : seed.approverEmail,
    status: 'OPEN',
    dueAt: new Date(),
    tokenEnc: w.crypto.encrypt('a'.repeat(43)),
  });
  return { ...w, notifier: w.approvalNotifier };
}

test('e-mail fora do ar ou aprovador sem e-mail: nada lança; etapa da coordenação avisa notifyEmails (Review Focus 5)', async () => {
  await assert.doesNotReject(() => makeDeps({ mailFails: true }).notifier.stepOpened(STEP));
  const none = makeDeps({ approverEmail: null }); await none.notifier.stepOpened(STEP); assert.equal(none.sent.length, 0);
  const coord = makeDeps({ approverType: 'COORDINATION', notifyEmails: ['a@exemplo.com', 'b@exemplo.com'] }); await coord.notifier.stepOpened(STEP);
  assert.deepEqual(coord.sent.map((m) => m.to), ['a@exemplo.com', 'b@exemplo.com']);
});
test('prazo vencido: lembrete com o link ao aprovador; "parada" ao responsável e à equipe, um e-mail por endereço', async () => {
  const w = makeDeps({ notifyEmails: ['equipe@exemplo.com', 'U1@example.com'] });
  await w.notifier.overdue(STEP);
  assert.deepEqual(w.sent.map((m) => [m.to, m.subject.split(':')[0]]), [
    ['marcos@exemplo.com', 'Lembrete'],
    ['u1@example.com', 'Aprovação parada'],
    ['equipe@exemplo.com', 'Aprovação parada'],
  ]);
  assert.match(w.sent[0].text ?? '', /\/p\/igreja-exemplo\/aprovacao\/a{43}/);
  assert.doesNotMatch(w.sent[1].text ?? '', /aprovacao\/a/);
});
