import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { makeFlowDeps } from './testing/flow-deps';

test('envia: primeira etapa aberta com prazo e link; a demanda vai para "Em aprovação"; a rodada soma 1', async () => {
  const { flow, calls, ids, users } = makeFlowDeps({ settings: { approvalDueDays: 2 } });
  const dto = await flow.send(users.team, ids.task, ids.version, {});
  assert.deepEqual(dto.steps.map((s) => [s.stepOrder, s.approverType, s.status]), [[1, 'REQUESTER', 'OPEN'], [2, 'COORDINATION', 'WAITING']]);
  assert.equal(new Date(dto.steps[0].dueAt!).getTime() - new Date(dto.sentForApprovalAt!).getTime(), 2 * 86_400_000);
  assert.match(dto.steps[0].approvalUrl!, /\/p\/igreja-exemplo\/aprovacao\/[\w-]{43}$/);
  assert.deepEqual([calls.moves, calls.history.map((h) => h.kind), calls.history[0].meta.round, calls.audit.map((a) => a.action), calls.notified], [[[ids.task, 'IN_APPROVAL']], ['SENT_FOR_APPROVAL'], 1, ['SEND'], ['stepOpened']]);
});
test('sem aprovadores: aprovada na hora, entra no acervo e não soma rodada (D3)', async () => {
  const { flow, calls, ids, users } = makeFlowDeps({ chain: [] });
  const dto = await flow.send(users.team, ids.task, ids.version, {});
  assert.deepEqual([dto.state, dto.steps, calls.moves, calls.libraryEntered], ['APPROVED', [], [[ids.task, 'APPROVED']], 1]);
  assert.deepEqual([calls.history[0].meta.noApprovers, calls.history[0].meta.round, calls.notified], [true, 0, ['versionApproved']]);
});
test('recusa fora de hora, e o segundo clique em "Enviar" (Review Focus 1)', async () => {
  for (const seed of [{ taskStatus: 'TODO' }, { fileStatuses: ['ACTIVE', 'PROCESSING'] }, { claimCount: 0 }] as const) {
    const { flow, calls, ids, users } = makeFlowDeps(seed);
    await assert.rejects(() => flow.send(users.team, ids.task, ids.version, {}), ConflictException);
    assert.deepEqual([calls.moves, calls.history, calls.notified], [[], [], []]);
  }
});
test('demanda em aprovação: só recebe versão nova se nenhuma estiver esperando resposta', async () => {
  const withDraft = (sent: NonNullable<Parameters<typeof makeFlowDeps>[0]>['sent'], final: string | null) => {
    const w = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent });
    w.rows.mediaDeliverable[0].finalDecision = final;
    w.add('mediaDeliverable', { id: 'v2', taskId: 't1', version: 2 });
    w.file('b1', 't1');
    w.add('mediaDeliverableFile', { deliverableId: 'v2', assetId: 'b1' });
    return w;
  };
  const waiting = withDraft([{ approverType: 'REQUESTER', status: 'OPEN' }], null);
  await assert.rejects(() => waiting.flow.send(waiting.users.team, 't1', 'v2', {}), ConflictException);
  const stuck = withDraft([{ approverType: 'REQUESTER', status: 'DECIDED', decision: 'CHANGES_REQUESTED' }], 'CHANGES_REQUESTED');
  await stuck.flow.send(stuck.users.team, 't1', 'v2', {});
  assert.deepEqual(stuck.calls.notified, ['stepOpened']);
});
test('o cartão não muda ao enviar: quem enviou fica sabendo, e o aprovador não é chamado à toa', async () => {
  const { flow, calls, ids, users } = makeFlowDeps({ moveFails: true });
  await assert.rejects(() => flow.send(users.team, ids.task, ids.version, {}), ServiceUnavailableException);
  assert.deepEqual(calls.notified, []);
});
test('alerta de muitas rodadas ao chegar no limite, uma vez por demanda', async () => {
  const run = async (seed: Parameters<typeof makeFlowDeps>[0]) => { const d = makeFlowDeps({ taskStatus: 'CHANGES_REQUESTED', settings: { maxRoundsBeforeAlert: 3 }, ...seed }); await d.flow.send(d.users.team, d.ids.task, d.ids.version, {}); return d.calls; };
  const first = await run({ approvalRound: 2 }), again = await run({ approvalRound: 3, events: ['ROUNDS_ALERT'] });
  assert.deepEqual([first.history.map((h) => h.kind), first.notified, again.history.map((h) => h.kind)], [['SENT_FOR_APPROVAL', 'ROUNDS_ALERT'], ['stepOpened', 'roundsAlert'], ['SENT_FOR_APPROVAL']]);
});
test('enviar de novo encerra a versão que ficou parada em aprovação, e o link dela', async () => {
  const w = makeFlowDeps({ taskStatus: 'IN_PROGRESS', sent: [{ approverType: 'REQUESTER', status: 'OPEN' }, { approverType: 'COORDINATION', status: 'WAITING' }] });
  w.add('mediaDeliverable', { id: 'v2', taskId: 't1', version: 2 });
  w.file('b1', 't1');
  w.add('mediaDeliverableFile', { deliverableId: 'v2', assetId: 'b1' });
  await w.flow.send(w.users.team, 't1', 'v2', {});
  const of = (id: string) => w.rows.mediaApprovalStep.filter((s) => s.deliverableId === id).map((s) => s.status);
  assert.deepEqual([of('v1'), of('v2')], [['SKIPPED', 'SKIPPED'], ['OPEN', 'WAITING']]);
});
test('prévia do envio: contato só para a coordenação', async () => {
  const { flow, ids, users } = makeFlowDeps();
  const [asTeam, asCoord] = [await flow.preview(users.team, ids.task, ids.version), await flow.preview(users.coord, ids.task, ids.version)];
  assert.deepEqual([asTeam.noApprovers, asTeam.steps.map((s) => s.approverPhone), asCoord.steps[0].approverPhone], [false, [null, null], '27999990000']);
});
