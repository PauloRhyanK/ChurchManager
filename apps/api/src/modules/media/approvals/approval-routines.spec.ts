import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeFlowDeps } from './testing/flow-deps';

const late = [{ approverType: 'REQUESTER', status: 'OPEN', dueAt: new Date('2026-12-21T12:00:00Z'), remindedAt: null }] as const, noon = new Date('2026-12-21T15:00:00Z');
test('prazo vencido: um único lembrete, só de dia e só com a demanda em aprovação', async () => {
  const a = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: late });
  assert.deepEqual([await a.routines.remind(noon), await a.routines.remind(new Date('2026-12-21T16:00:00Z')), a.calls.notified], [1, 0, ['overdue']]);
  assert.equal(await makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: late }).routines.remind(new Date('2026-12-22T02:00:00Z')), 0);   // 23h de Brasília
  assert.equal(await makeFlowDeps({ taskStatus: 'CANCELED', sent: late }).routines.remind(noon), 0);                                 // Review Focus 2
});
test('pendentes: as etapas de quem está logado e, para a coordenação, as dela', async () => {
  const w = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: [{ approverType: 'COORDINATION', status: 'OPEN' }] });
  assert.deepEqual([(await w.flow.pending(w.users.coord)).map((p) => [p.stepId, p.deliverableId, p.version]), await w.flow.pending(w.users.team)], [[['s1', 'v1', 1]], []]);
  w.stored('t1').status = 'CANCELED';
  assert.deepEqual(await w.flow.pending(w.users.coord), []);
});
