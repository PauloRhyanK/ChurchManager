import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TENANT_A as TENANT } from '../tasks/testing';
import { ApprovalSummaryService } from './approval-summary.service';
import { approvalWorld } from './testing/approval-world';

type Version = { version: number; sent: boolean; thumb: string; steps: string[] };
function makeDeps(seed: { maxRoundsBeforeAlert: number; tasks: { id: string; approvalRound: number; versions: Version[] }[] }) {
  const w = approvalWorld();
  w.setSettings({ maxRoundsBeforeAlert: seed.maxRoundsBeforeAlert });
  for (const t of seed.tasks) {
    w.task(t.id, { approvalRound: t.approvalRound, status: 'IN_APPROVAL' });
    for (const v of t.versions) {
      const id = `${t.id}-v${v.version}`;
      w.add('mediaDeliverable', { id, taskId: t.id, version: v.version, sentForApprovalAt: v.sent ? new Date() : null });
      w.file(`${id}-a`, t.id, { thumbKey: v.thumb.replace('https://r2.exemplo/', '') });
      w.add('mediaDeliverableFile', { deliverableId: id, assetId: `${id}-a` });
      v.steps.forEach((status, i) => w.add('mediaApprovalStep', { deliverableId: id, stepOrder: i + 1, approverType: 'COORDINATION', approverName: 'Coordenação', status }));
    }
  }
  return { ...w, summary: new ApprovalSummaryService(w.prisma, w.storage, w.workflow, w.view) };
}

test('cartão: miniatura da versão mais nova, "v2 · 1 de 2" e o sinal de muitas rodadas', async () => {
  const { summary } = makeDeps({ maxRoundsBeforeAlert: 3, tasks: [{ id: 'A', approvalRound: 3, versions: [{ version: 2, sent: true, thumb: 'https://r2.exemplo/t2', steps: ['OPEN', 'WAITING'] }] }, { id: 'B', approvalRound: 0, versions: [] }] });
  const map = await summary.forCards(TENANT, ['A', 'B']);
  assert.deepEqual([map.get('A'), map.get('B')], [{ thumbUrl: 'https://r2.exemplo/t2', approval: { version: 2, stepOrder: 1, stepCount: 2, roundsAlert: true } }, { thumbUrl: null, approval: null }]);
});
test('rascunho novo muda a miniatura, mas o cartão continua mostrando a etapa da versão enviada', async () => {
  const { summary } = makeDeps({ maxRoundsBeforeAlert: 3, tasks: [{ id: 'A', approvalRound: 1, versions: [{ version: 1, sent: true, thumb: 'https://r2.exemplo/t1', steps: ['OPEN'] }, { version: 2, sent: false, thumb: 'https://r2.exemplo/t2', steps: [] }] }] });
  assert.deepEqual((await summary.forCards(TENANT, ['A'])).get('A'), { thumbUrl: 'https://r2.exemplo/t2', approval: { version: 1, stepOrder: 1, stepCount: 1, roundsAlert: false } });
});
