import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type ChainItem,
  closeStep,
  deliverableState,
  fileMedia,
  finalAdjustItems,
  isReminderWindow,
  linkAccess,
  planSteps,
  worstDecision,
} from './approval-rules';

const sent = { sentForApprovalAt: new Date('2026-12-21T12:00:00Z'), finalDecision: null, withdrawnAt: null };
const step = (id: string, stepOrder: number, status = 'WAITING', decision: string | null = null) => ({ id, stepOrder, approverType: 'COORDINATION', approverUserId: null, status, decision, decidedAt: null }) as never;
const request = { requesterName: 'Marcos Silva', requesterPhone: '27999990000', requesterEmail: null, approverName: null, approverPhone: null, approverEmail: null };
const activeUsers = new Map([['u1', { name: 'Pr. João', email: 'joao@exemplo.com' }]]);
const chain = [{ type: 'REQUESTER' }, { type: 'USER', userId: 'u1' }, { type: 'USER', userId: 'u9' }, { type: 'COORDINATION' }] as ChainItem[];
test('situação da versão e pior decisão', () => {
  assert.deepEqual([deliverableState({ ...sent, sentForApprovalAt: null }, false), deliverableState(sent, false), deliverableState(sent, true), deliverableState({ ...sent, withdrawnAt: new Date() }, true),
    deliverableState({ ...sent, finalDecision: 'CHANGES_REQUESTED' }, true)], ['DRAFT', 'IN_APPROVAL', 'SUPERSEDED', 'WITHDRAWN', 'CHANGES_REQUESTED']);
  assert.deepEqual([worstDecision([]), worstDecision(['APPROVED', 'APPROVED_WITH_NOTES']), worstDecision(['APPROVED_WITH_NOTES', 'CHANGES_REQUESTED', 'APPROVED'])], ['APPROVED', 'APPROVED_WITH_NOTES', 'CHANGES_REQUESTED']);
});
test('a cadeia do tipo vira etapas', () => {
  const steps = planSteps({ chain, request, activeUsers });   // u9 não está ativo
  assert.deepEqual(steps.map((s) => [s.stepOrder, s.approverType, s.approverName, s.approverPhone]), [[1, 'REQUESTER', 'Marcos Silva', '27999990000'], [2, 'USER', 'Pr. João', null], [3, 'COORDINATION', 'Coordenação', null]]);
  assert.equal(planSteps({ chain, request: { ...request, approverName: 'Lúcia', approverPhone: '27988880000' }, activeUsers })[0].approverPhone, '27988880000');
  assert.equal(planSteps({ chain, request, activeUsers, override: { name: 'Marcos S.', email: 'm@exemplo.com' } })[0].approverEmail, 'm@exemplo.com');
  assert.deepEqual([planSteps({ chain, request: null, activeUsers }), planSteps({ chain: null, request, activeUsers }), planSteps({ chain: [{ type: 'REQUESTER' }], request: null, activeUsers })]
    .map((p) => p.map((s) => s.approverType)), [['USER', 'COORDINATION'], ['COORDINATION'], []]);   // sem pedido · sem tipo de peça · sem aprovadores
});
test('sequência: o percurso do "Pronto quando", e pular não conta (D4)', () => {
  const v1 = [step('a', 1, 'OPEN'), step('b', 2)], v2 = [step('a', 1, 'DECIDED', 'APPROVED_WITH_NOTES'), step('b', 2, 'OPEN')];
  assert.deepEqual(closeStep(v1, 'a', 'CHANGES_REQUESTED'), { openStepId: null, skipStepIds: ['b'], final: 'CHANGES_REQUESTED' });
  assert.deepEqual(closeStep(v1, 'a', 'APPROVED'), { openStepId: 'b', skipStepIds: [], final: null });
  assert.deepEqual([closeStep(v2, 'b', 'APPROVED').final, closeStep(v2, 'b', 'SKIPPED').final, closeStep([step('a', 1, 'OPEN')], 'a', 'SKIPPED').final], ['APPROVED_WITH_NOTES', 'APPROVED_WITH_NOTES', 'APPROVED']);
});
test('arquivo sem prévia é FILE, SVG incluso (Review Focus 4); janelas do link e do lembrete; itens do "aprovar com ajuste"', () => {
  assert.deepEqual(['image/jpeg', 'video/mp4', 'audio/mpeg', 'application/pdf', 'image/svg+xml', 'application/zip'].map(fileMedia), ['IMAGE', 'VIDEO', 'AUDIO', 'FILE', 'FILE', 'FILE']);
  const now = new Date('2027-03-01T12:00:00Z'), ago = (d: number) => new Date(now.getTime() - d * 86_400_000);
  assert.deepEqual([linkAccess({ status: 'OPEN', decidedAt: null }, now), linkAccess({ status: 'DECIDED', decidedAt: ago(60) }, now), linkAccess({ status: 'SKIPPED', decidedAt: ago(61) }, now)], ['OPEN', 'READ_ONLY', 'GONE']);
  assert.deepEqual(['10:59', '11:00', '22:59', '23:00'].map((h) => isReminderWindow(new Date(`2026-12-21T${h}:00Z`))), [false, true, true, false]);   // 7h59, 8h, 19h59 e 20h de Brasília
  assert.deepEqual(finalAdjustItems('Trocar a fonte', ['A data está pequena']), ['Ajuste final: A data está pequena', 'Ajuste final: Trocar a fonte']);
  assert.equal(finalAdjustItems(undefined, ['x'.repeat(400)])[0].length, 255);
});
