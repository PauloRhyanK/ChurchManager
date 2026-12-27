import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newRow } from '../settings/testing';
import { TENANT_A } from '../tasks/testing';
import type { Viewer } from './approval-access.service';
import { type DeliverableRow, toDeliverableDto } from './deliverable.view';

const sentRow = {
  ...newRow('mediaDeliverable', { id: 'v1', tenantId: TENANT_A, taskId: 't1', version: 1, sentForApprovalAt: new Date() }),
  files: [{ ...newRow('mediaDeliverableFile', { id: 'f1', deliverableId: 'v1', assetId: 'a1' }), annotations: [] }],
  steps: [
    newRow('mediaApprovalStep', {
      id: 's1', deliverableId: 'v1', stepOrder: 1, approverType: 'REQUESTER', approverName: 'Marcos Silva',
      approverPhone: '27999990000', approverEmail: 'marcos@exemplo.com', status: 'OPEN', tokenHash: 'h', tokenEnc: 'e', dueAt: new Date(),
    }),
  ],
} as unknown as DeliverableRow;
type Ctx = Parameters<typeof toDeliverableDto>[1];
const ctx: Omit<Ctx, 'viewer'> = {
  newerSent: false,
  taskStatus: 'IN_APPROVAL',
  assets: new Map([['a1', { id: 'a1', contentType: 'image/png' }]]) as unknown as Ctx['assets'],
  fileUrls: new Map([['a1', 'https://r2.exemplo/web']]),
  links: new Map([['s1', { approvalUrl: 'https://painel.exemplo/p/igreja-exemplo/aprovacao/tok', whatsappUrl: 'https://wa.me/5527999990000' }]]),
  now: new Date(),
};

test('link e contato do aprovador externo: cada um vê só o que pode', () => {
  const step = (viewer: Viewer) => toDeliverableDto(sentRow, { ...ctx, viewer }).steps[0];   // sentRow: etapa REQUESTER OPEN com approverPhone '27999990000'; ctx.links tem o endereço dela
  const producer = { userId: 'ana', isAdmin: false, canTouch: true }, approver = { userId: 'pastor', isAdmin: false, canTouch: false }, coord = { userId: 'c', isAdmin: true, canTouch: true };
  assert.deepEqual([step(producer).approvalUrl, step(producer).approverPhone], ['https://painel.exemplo/p/igreja-exemplo/aprovacao/tok', null]);
  assert.deepEqual([step(approver).approvalUrl, step(approver).whatsappUrl], [null, null]);
  assert.equal(step(coord).approverPhone, '27999990000');
  assert.doesNotMatch(JSON.stringify(toDeliverableDto(sentRow, { ...ctx, viewer: coord })), /tokenHash|tokenEnc|storageKey/);
});
