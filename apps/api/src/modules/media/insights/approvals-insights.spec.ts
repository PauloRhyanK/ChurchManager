import assert from 'node:assert/strict';
import test from 'node:test';
import { approvalsBlock, type StepRow, stepWaitStart } from './approvals-insights';

const at = (iso: string) => new Date(`2026-${iso}:00:00Z`);
const RANGE = { gte: at('11-01T03'), lt: at('12-01T03') };
const S = (o: Partial<StepRow>): StepRow => ({ stepOrder: 1, approverType: 'REQUESTER', status: 'DECIDED', decision: 'APPROVED', dueAt: null, decidedAt: null, decidedOnBehalf: false, ...o });
const V1 = { sentForApprovalAt: at('11-02T12'), steps: [S({ decidedAt: at('11-03T12'), dueAt: at('11-04T12') }),
  S({ stepOrder: 2, approverType: 'COORDINATION', decision: 'APPROVED_WITH_NOTES', decidedAt: at('11-03T18'), dueAt: at('11-05T18') })] };
const V2 = { sentForApprovalAt: at('11-10T12'), steps: [S({ status: 'SKIPPED', decision: null }), // a primeira etapa foi pulada
  S({ stepOrder: 2, approverType: 'COORDINATION', decision: 'CHANGES_REQUESTED', decidedAt: at('11-13T12'), dueAt: at('11-12T12') })] };
const V3 = { sentForApprovalAt: at('11-20T12'), steps: [S({ decidedAt: at('11-22T12'), dueAt: at('11-22T12'), decidedOnBehalf: true })] };
const OLD = { sentForApprovalAt: at('10-20T12'), steps: [S({ decidedAt: at('10-21T12') })] }; // respondida fora do período
test('tempo de resposta: a primeira etapa conta do envio; as seguintes, da decisão anterior; pulada não vira início', () => {
  assert.equal(stepWaitStart(V1, V1.steps[1])?.toISOString(), '2026-11-03T12:00:00.000Z');
  assert.equal(stepWaitStart(V2, V2.steps[1])?.toISOString(), '2026-11-10T12:00:00.000Z');
  assert.equal(stepWaitStart({ sentForApprovalAt: null, steps: [S({})] }, S({})), null);
});
test('bloco Aprovação bate com o conjunto montado', () => {
  const b = approvalsBlock({ rounds: [1, 1, 2, 3, 0], versionsSent: 3, deliverables: [V1, V2, V3, OLD], range: RANGE });
  assert.deepEqual(b.rounds, { n: 4, avg: 1.8, median: 1.5, one: 2, two: 1, threeOrMore: 1 });
  assert.deepEqual([b.firstTime, b.noApproval, b.versionsSent], [{ count: 2, rate: 0.5 }, 1, { value: 3 }]);
  assert.deepEqual(b.responseTime, { n: 4, avgDays: 1.6, medianDays: 1.5 }); // 1, 0,25, 3 e 2 dias
  assert.deepEqual(b.onTime, { n: 4, count: 3, rate: 0.75 });
  assert.deepEqual([b.decisions, b.onBehalf], [{ approved: 2, approvedWithNotes: 1, changesRequested: 1 }, 1]);
  assert.deepEqual(b.byApproverType.map((t) => [t.approverType, t.n, t.avgDays]), [['REQUESTER', 2, null], ['COORDINATION', 2, null], ['USER', 0, null]]);
});
test('sem respostas: zeros e null', () => {
  const b = approvalsBlock({ rounds: [], versionsSent: 0, deliverables: [], range: RANGE });
  assert.deepEqual([b.rounds.avg, b.firstTime.rate, b.responseTime.avgDays, b.onTime.rate], [null, null, null, null]);
});
