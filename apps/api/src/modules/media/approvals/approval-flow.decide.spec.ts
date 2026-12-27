import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { bia, u1 } from '../tasks/testing';
import { assertPanelDecision, canDecide, type StepLite } from './approval-rules';
import { makeFlowDeps } from './testing/flow-deps';

const ext = { id: 's1', stepOrder: 1, approverType: 'REQUESTER', approverUserId: null, status: 'OPEN', decision: null, decidedAt: null } as StepLite, own = { ...ext, id: 's2', approverType: 'USER', approverUserId: 'pastor' } as StepLite;
const live = { taskStatus: 'IN_APPROVAL', state: 'IN_APPROVAL' } as const, coord = { userId: 'coord', isAdmin: true }, pastor = { userId: 'pastor', isAdmin: false }, team = { userId: 'ana', isAdmin: false };
const two = [{ approverType: 'REQUESTER', status: 'OPEN' }, { approverType: 'COORDINATION', status: 'WAITING' }] as const;
test('pelo link só responde a etapa externa aberta, com versão e demanda em aprovação (D5)', () => {
  assert.equal(canDecide(ext, live, 'LINK'), true);
  for (const [s, c] of [[{ ...ext, status: 'DECIDED' }, live], [{ ...ext, status: 'SKIPPED' }, live], [ext, { ...live, state: 'SUPERSEDED' }], [ext, { ...live, state: 'WITHDRAWN' }],
    [ext, { ...live, taskStatus: 'CANCELED' }], [ext, { ...live, taskStatus: 'APPROVED' }], [own, live]] as const) assert.equal(canDecide(s as StepLite, c, 'LINK'), false);
});
test('no painel: etapa de usuário, ele ou a coordenação; as outras, só a coordenação; em nome de alguém exige onBehalf e observação', () => {
  assert.deepEqual([own, ext, { ...ext, approverType: 'COORDINATION' } as StepLite].map((s) => [pastor, coord, team].map((v) => canDecide(s, live, v))), [[true, true, false], [false, true, false], [false, true, false]]);
  for (const dto of [{ decision: 'APPROVED' }, { decision: 'APPROVED', onBehalf: true }] as const) assert.throws(() => assertPanelDecision(ext, coord, dto), BadRequestException);
  assert.doesNotThrow(() => assertPanelDecision(ext, coord, { decision: 'APPROVED', onBehalf: true, note: 'Aprovou por telefone' }));
  assert.throws(() => assertPanelDecision(own, coord, { decision: 'APPROVED', onBehalf: true, note: 'x' }), BadRequestException);   // só existe em etapa externa
  assert.throws(() => assertPanelDecision(ext, team, { decision: 'APPROVED', onBehalf: true, note: 'x' }), ForbiddenException);
});
test('etapa que não está aberta responde 409 e não grava nada, inclusive no toque duplo (Review Focus 1 e 2)', async () => {
  for (const seed of [{ sent: [{ approverType: 'REQUESTER', status: 'DECIDED', decision: 'APPROVED' }] }, { sent: two, claimCount: 0 }, { sent: two, taskStatus: 'CANCELED' }] as const) {
    const { flow, calls, ids } = makeFlowDeps({ taskStatus: 'IN_APPROVAL', ...seed });
    await assert.rejects(() => flow.decideFromLink(ids.steps[0], { decision: 'APPROVED' }), ConflictException);
    assert.deepEqual([calls.history, calls.moves, calls.notified], [[], [], []]);
  }
});
test('pedir ajustes pelo link encerra a versão, e o registro diz quem, qual versão e por onde', async () => {
  const { flow, calls, ids } = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two });
  await assert.rejects(() => flow.decideFromLink(ids.steps[0], { decision: 'CHANGES_REQUESTED' }), BadRequestException);   // sem comentário nem observação
  await flow.decideFromLink(ids.steps[0], { decision: 'CHANGES_REQUESTED', note: 'A data está errada' });
  assert.deepEqual(calls.history[0], { kind: 'DECISION', actor: null, meta: { deliverableId: ids.version, version: 1, stepId: ids.steps[0], stepOrder: 1, decision: 'CHANGES_REQUESTED', via: 'LINK', approverName: 'Marcos Silva', onBehalf: false } });
  assert.deepEqual([calls.moves, calls.audit.map((a) => a.action), calls.notified], [[[ids.task, 'CHANGES_REQUESTED']], ['REQUEST_CHANGES'], ['changesRequested']]);
});
test('"aprovar com ajuste" segue para a próxima etapa, sem nova rodada, e cria os itens do checklist', async () => {
  const { flow, calls, ids } = makeFlowDeps({ taskStatus: 'IN_APPROVAL', approvalRound: 1, sent: two, comments: ['A data está pequena'] });
  await flow.decideFromLink(ids.steps[0], { decision: 'APPROVED_WITH_NOTES' });
  assert.deepEqual([calls.moves, calls.checklist, calls.notified], [[], ['Ajuste final: A data está pequena'], ['stepOpened']]);
  assert.ok(!calls.writes.some((w) => w.model === 'mediaTask' && 'approvalRound' in w.data));
});
test('última etapa: resultado final, acervo e "Aprovado"; a resposta em nome do solicitante fica registrada', async () => {
  const last = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: [{ approverType: 'REQUESTER', status: 'DECIDED', decision: 'APPROVED_WITH_NOTES' }, { approverType: 'COORDINATION', status: 'OPEN' }] });
  const done = await last.flow.decideFromPanel(last.users.coord, last.ids.steps[1], { decision: 'APPROVED' });
  assert.deepEqual([done.state, last.calls.moves, last.calls.libraryEntered, last.calls.notified], ['APPROVED_WITH_NOTES', [[last.ids.task, 'APPROVED']], 1, ['versionApproved']]);
  const b = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two }), dto = await b.flow.decideFromPanel(b.users.coord, b.ids.steps[0], { decision: 'APPROVED', onBehalf: true, note: 'Aprovou por telefone' });
  assert.deepEqual([dto.steps[0].decidedOnBehalf, dto.steps[0].decidedByName, dto.steps[1].status], [true, 'Coordenadora Exemplo', 'OPEN']);
  assert.deepEqual([b.calls.history[0].meta.via, b.calls.history[0].meta.onBehalf, b.calls.history[0].meta.approverName], ['PANEL', true, 'Marcos Silva']);
});
test('systemMove falha depois do commit: tenta de novo, a resposta vale e a equipe é avisada (Review Focus 5)', async () => {
  const { flow, calls, ids } = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: [{ approverType: 'REQUESTER', status: 'OPEN' }], moveFails: true });
  await flow.decideFromLink(ids.steps[0], { decision: 'CHANGES_REQUESTED', note: 'A data está errada' });
  assert.deepEqual([calls.history.map((h) => h.kind), calls.notified, calls.moves.length], [['DECISION'], ['changesRequested'], 3]);
  await assert.rejects(() => flow.decideFromLink(ids.steps[0], { decision: 'APPROVED' }), ConflictException);
});
test('a auditoria aponta para a versão, com a demanda no meta', async () => {
  const w = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two });
  await w.flow.decideFromLink(w.ids.steps[0], { decision: 'APPROVED' });
  assert.deepEqual(w.audit.map((a) => [a.entityType, a.entityId, (a.meta as Record<string, unknown>).taskId]), [['MediaDeliverable', w.ids.version, w.ids.task]]);
});
test('reenviar troca o token (o endereço antigo deixa de existir) e só vale em etapa externa aberta', async () => {
  const c = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two }), first = (await c.flow.resend(c.users.team, c.ids.steps[0], {})).approvalUrl;
  assert.notEqual((await c.flow.resend(c.users.team, c.ids.steps[0], { email: 'novo@exemplo.com' })).approvalUrl, first);
  assert.deepEqual([c.calls.history.map((h) => h.kind), c.calls.audit[0].action, c.calls.audit[0].meta.resend], [['LINK_RESENT', 'LINK_RESENT'], 'SEND', true]);
  await assert.rejects(() => c.flow.resend(c.users.team, c.ids.steps[1], {}), ConflictException);
});
test('pular é só da coordenação; retirar devolve a demanda e encerra as etapas', async () => {
  const a = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two });
  await assert.rejects(() => a.flow.skip(a.users.team, 's1', { reason: 'Sem resposta' }), ForbiddenException);
  const dto = await a.flow.skip(a.users.coord, 's1', { reason: 'Sem resposta' });
  assert.deepEqual([dto.steps.map((s) => s.status), dto.steps[0].skipReason, a.calls.history[0].kind, a.calls.notified], [['SKIPPED', 'OPEN'], 'Sem resposta', 'STEP_SKIPPED', ['stepOpened']]);
  const b = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two });
  const out = await b.flow.withdraw(b.users.team, b.ids.task, b.ids.version, {});
  assert.deepEqual([out.state, out.steps.map((s) => s.status), b.calls.moves], ['WITHDRAWN', ['SKIPPED', 'SKIPPED'], [['t1', 'IN_PROGRESS']]]);
  await assert.rejects(() => b.flow.withdraw(b.users.team, b.ids.task, b.ids.version, {}), ConflictException);
});
test('etapa de outra igreja, ou de demanda que a pessoa não vê, é 404', async () => {
  const w = makeFlowDeps({ taskStatus: 'IN_APPROVAL', sent: two });
  for (const user of [bia, u1]) await assert.rejects(() => w.flow.decideFromPanel(user, 's1', { decision: 'APPROVED' }), NotFoundException);
});
