import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TENANT_A as TENANT } from '../tasks/testing';
import { approvalWorld } from './testing/approval-world';

function makeDeps(seed: { openRequesterStepOf: string[]; decidedRequesterStepOf: string[] }) {
  const w = approvalWorld();
  for (const id of [...seed.openRequesterStepOf, ...seed.decidedRequesterStepOf, 'T3']) {
    w.task(id, { status: 'IN_APPROVAL' });
    w.add('mediaDeliverable', { id: `v-${id}`, taskId: id, version: 1, sentForApprovalAt: new Date() });
    if (id === 'T3') continue;
    const status = seed.openRequesterStepOf.includes(id) ? 'OPEN' : 'DECIDED';
    const { tokenHash, tokenEnc } = w.approvalLinks.issue();
    w.add('mediaApprovalStep', { deliverableId: `v-${id}`, stepOrder: 1, approverType: 'REQUESTER', approverName: 'Marcos Silva', status, tokenHash, tokenEnc });
  }
  return { ...w, links: w.approvalLinks };
}

test('acompanhamento: o solicitante aprova pelo próprio link, salvo se o briefing indicou outra pessoa', async () => {
  const { links } = makeDeps({ openRequesterStepOf: ['T1'], decidedRequesterStepOf: ['T2'] }), tenant = { id: TENANT, slug: 'igreja-exemplo' };
  const urls = await links.trackingApprovalUrls(tenant, { approverName: null }, ['T1', 'T2', 'T3']);
  assert.deepEqual([...urls.keys()], ['T1']); assert.match(urls.get('T1')!, /\/p\/igreja-exemplo\/aprovacao\//);
  assert.equal((await links.trackingApprovalUrls(tenant, { approverName: 'Lúcia' }, ['T1'])).size, 0);
});
