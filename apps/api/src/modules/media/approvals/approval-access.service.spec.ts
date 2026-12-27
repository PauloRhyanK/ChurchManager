import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { member } from '../settings/testing';
import { TENANT_A, TENANT_B as OTHER_TENANT } from '../tasks/testing';
import { approvalWorld } from './testing/approval-world';

const TASK = 't1';
/** Só `MEDIA` `VIEW`. */
const volunteer = (id: string) => member({ MEDIA: 'VIEW' }, TENANT_A, id);

function makeDeps(seed: { assigneeId: string; stepApprovers: string[] }) {
  const w = approvalWorld();
  w.task(TASK, { assigneeId: seed.assigneeId });
  w.add('mediaDeliverable', { id: 'v1', taskId: TASK, version: 1, sentForApprovalAt: new Date() });
  seed.stepApprovers.forEach((approverUserId, i) =>
    w.add('mediaApprovalStep', { deliverableId: 'v1', stepOrder: i + 1, approverType: 'USER', approverUserId, approverName: approverUserId }),
  );
  return w;
}

test('quem não vê a demanda recebe 404; o aprovador indicado vê, sem poder mexer (D6)', async () => {
  const { access } = makeDeps({ assigneeId: 'ana', stepApprovers: ['pastor'] });   // volunteer(id): AuthUser só com MEDIA VIEW
  await assert.rejects(() => access.loadTask(volunteer('bia'), TASK, 'see'), NotFoundException);
  await assert.rejects(() => access.loadTask({ ...volunteer('ana'), tenantId: OTHER_TENANT }, TASK, 'see'), NotFoundException);
  assert.equal((await access.loadTask(volunteer('pastor'), TASK, 'see')).id, TASK);
  await assert.rejects(() => access.loadTask(volunteer('pastor'), TASK, 'touch'), ForbiddenException);
});
