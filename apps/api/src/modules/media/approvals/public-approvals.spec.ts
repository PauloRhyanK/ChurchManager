import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoneException, NotFoundException } from '@nestjs/common';
import { allowedPerMinute, newRow, type Row } from '../settings/testing';
import { TENANT_A, TENANT_B } from '../tasks/testing';
import { hashApprovalToken } from './approval-links.service';
import { type PublicApprovalData, toPublicApprovalView } from './public-approval.view';
import { PublicApprovalsController } from './public-approvals.controller';
import { approvalWorld } from './testing/approval-world';

const TOKEN = 'k'.repeat(43);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

function makeDeps(seed: { step: Row }) {
  const w = approvalWorld();
  w.add('mediaApprovalStep', { id: 's1', deliverableId: 'v1', stepOrder: 1, approverType: 'REQUESTER', approverName: 'Marcos Silva', tokenHash: hashApprovalToken(TOKEN), ...seed.step });
  const capture: { where?: Row } = {};
  const { findFirst } = w.db.mediaApprovalStep;
  Object.assign(w.db.mediaApprovalStep, { findFirst: (args: Row) => ((capture.where = args.where), findFirst(args)) });
  return { ...w, links: w.approvalLinks, capture };
}

const step = newRow('mediaApprovalStep', {
  id: 's1', tenantId: TENANT_A, deliverableId: 'v2', stepOrder: 1, approverType: 'REQUESTER', approverName: 'Marcos Silva', status: 'OPEN',
  approverPhone: '27999990000', approverEmail: 'marcos@exemplo.com', tokenHash: 'hash', tokenEnc: 'cifrado', dueAt: new Date(),
});
const annotation = (over: Row) =>
  newRow('mediaAnnotation', { tenantId: TENANT_A, deliverableFileId: 'f2', stepId: 's1', authorName: 'Marcos Silva', body: 'A data está pequena', ...over });
const file = { id: 'f2', label: 'Feed', contentType: 'image/png', width: 1080, height: 1350, url: 'https://r2.exemplo/web', thumbUrl: 'https://r2.exemplo/thumb' };
const data = {
  church: { name: 'Igreja Exemplo', logoUrl: null },
  task: { number: 112, title: 'Arte · Retiro de jovens', pieceType: 'Arte para redes', status: 'IN_APPROVAL' },
  briefing: { objective: 'Levar os jovens', mandatoryText: '15 a 17/01' },
  step,
  stepCount: 2,
  version: { number: 2, notes: 'Troquei a foto', state: 'IN_APPROVAL', files: [{ ...file, annotations: [annotation({ id: 'c1' }), annotation({ id: 'c2', stepId: null, authorId: 'ana', authorName: 'Ana' })] }] },
  previous: { number: 1, notes: null, state: 'CHANGES_REQUESTED', files: [{ ...file, id: 'f1', annotations: [] }] },
} as unknown as PublicApprovalData;

test('token inventado ou de outra igreja é 404; fora do prazo de leitura é 410', async () => {
  const { links, capture } = makeDeps({ step: { tenantId: TENANT_A, status: 'DECIDED', decidedAt: daysAgo(61) } });
  await assert.rejects(() => links.findByToken(TENANT_B, TOKEN), NotFoundException);
  assert.deepEqual(capture.where, { tokenHash: hashApprovalToken(TOKEN), tenantId: TENANT_B });
  await assert.rejects(() => links.findByToken(TENANT_A, 'inventado'), NotFoundException);
  await assert.rejects(() => links.findByToken(TENANT_A, TOKEN), GoneException);
});
test('a página não leva contato de ninguém, chave de storage nem token', () => {
  const view = toPublicApprovalView(data);   // data: etapa com approverPhone '27999990000', approverEmail 'marcos@exemplo.com' e tokenEnc; dois comentários, o segundo de um usuário do painel
  assert.doesNotMatch(JSON.stringify(view), /27999990000|@exemplo\.com|token|storageKey|authorId|decidedBy|approverPhone|approverEmail/);
  assert.deepEqual([Object.keys(view).sort(), Object.keys(view.briefing!).sort()], [['briefing', 'church', 'previous', 'step', 'task', 'version'], ['mandatoryText', 'objective']]);
});
test('"mine" só nos comentários da própria etapa; sem anterior na primeira versão; versão substituída ou demanda fora de aprovação não responde (Review Focus 2)', () => {
  assert.deepEqual(toPublicApprovalView(data).version.files[0].annotations.map((a) => a.mine), [true, false]);
  assert.equal(toPublicApprovalView({ ...data, previous: null }).previous, null);
  const old = toPublicApprovalView({ ...data, version: { ...data.version, state: 'SUPERSEDED' } });
  assert.deepEqual([old.step.canDecide, old.version.state, toPublicApprovalView({ ...data, task: { ...data.task, status: 'CANCELED' } }).step.canDecide], [false, 'SUPERSEDED', false]);
});
test('60 leituras e 20 escritas por minuto por IP', async () => {
  assert.equal(await allowedPerMinute(PublicApprovalsController, 'get'), 60);
  for (const h of ['addAnnotation', 'removeAnnotation', 'decide']) assert.equal(await allowedPerMinute(PublicApprovalsController, h), 20, h);
});
test('comentário de usuário do painel na mesma etapa não é "mine"', () => {
  const both = { ...data, version: { ...data.version, files: [{ ...data.version.files[0], annotations: [annotation({ id: 'c3', authorId: 'coord' })] }] } } as PublicApprovalData;
  assert.equal(toPublicApprovalView(both).version.files[0].annotations[0].mine, false);
});
