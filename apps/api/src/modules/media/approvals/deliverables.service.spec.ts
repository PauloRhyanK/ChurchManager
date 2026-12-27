import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { approvalWorld, team } from './testing/approval-world';

const [TASK, OTHER_TASK, V1, A1, A2, A3] = ['t1', 't2', 'v1', 'a1', 'a2', 'a3'];

function makeDeps(seed: {
  versions: { id: string; version: number; sentForApprovalAt: Date | null }[];
  assets: { id: string; uploadBatchId: string; inVersion?: string }[];
}) {
  const w = approvalWorld();
  w.task(TASK);
  w.task(OTHER_TASK);
  for (const v of seed.versions) w.add('mediaDeliverable', { taskId: TASK, ...v });
  for (const a of seed.assets) {
    w.file(a.id, a.uploadBatchId);
    if (a.inVersion) w.add('mediaDeliverableFile', { deliverableId: a.inVersion, assetId: a.id });
  }
  return { ...w, service: w.deliverables, team };
}

test('a versão só aceita arquivo desta demanda e fora de outra versão (D1); um rascunho por vez; enviada fica travada', async () => {
  const { service, team } = makeDeps({ versions: [{ id: V1, version: 1, sentForApprovalAt: new Date() }], assets: [{ id: A1, uploadBatchId: TASK }, { id: A2, uploadBatchId: OTHER_TASK }, { id: A3, uploadBatchId: TASK, inVersion: V1 }] });   // team: AuthUser que pode mexer na demanda
  await assert.rejects(() => service.createDraft(team, TASK, { files: [{ assetId: A2 }] }), NotFoundException);
  await assert.rejects(() => service.createDraft(team, TASK, { files: [{ assetId: A3 }] }), ConflictException);
  await assert.rejects(() => service.updateDraft(team, TASK, V1, { notes: 'x' }), ConflictException);
  assert.equal((await service.createDraft(team, TASK, { files: [{ assetId: A1, label: 'Feed' }] })).version, 2);
  await assert.rejects(() => service.createDraft(team, TASK, { files: [{ assetId: A1 }] }), ConflictException);   // já existe rascunho
});
test('apagar o rascunho apaga os arquivos dele, no storage e no registro', async () => {
  const w = makeDeps({ versions: [{ id: V1, version: 1, sentForApprovalAt: null }], assets: [{ id: A1, uploadBatchId: TASK, inVersion: V1 }, { id: A2, uploadBatchId: TASK }] });
  await w.service.removeDraft(team, TASK, V1);
  assert.deepEqual([w.rows.mediaDeliverable, w.rows.mediaAsset.map((a) => a.id)], [[], [A2]]);
  assert.deepEqual(w.deletedKeys, ['original/a1', 'thumb/a1', 'web/a1']);
});
