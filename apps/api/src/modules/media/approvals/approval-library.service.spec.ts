import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MediaTask, Prisma } from '@prisma/client';
import type { Row } from '../settings/testing';
import { libraryKindFor, taskCollectionName } from './approval-library.service';
import { approvalWorld } from './testing/approval-world';

const now = new Date('2026-12-21T15:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

type Cleanup = { asset: string; inLibrary: boolean; publishedDaysAgo?: number; canceledDaysAgo?: number };
function makeDeps(seed: { task?: Row; versions?: { id: string; finalDecision: string; assets: string[] }[]; cleanup?: Cleanup[] }) {
  const w = approvalWorld();
  const task = w.task('t1', seed.task);
  for (const [i, v] of (seed.versions ?? []).entries()) {
    w.add('mediaDeliverable', { id: v.id, taskId: 't1', version: i + 1, sentForApprovalAt: now, finalDecision: v.finalDecision });
    for (const assetId of v.assets) {
      w.file(assetId, 't1');
      w.add('mediaDeliverableFile', { deliverableId: v.id, assetId });
    }
  }
  for (const c of seed.cleanup ?? []) {
    const taskId = `task-${c.asset}`;
    w.task(taskId, {
      publishedAt: c.publishedDaysAgo ? daysAgo(c.publishedDaysAgo) : null,
      canceledAt: c.canceledDaysAgo ? daysAgo(c.canceledDaysAgo) : null,
    });
    w.add('mediaDeliverable', { id: `v-${c.asset}`, taskId, version: 1, sentForApprovalAt: daysAgo(120) });
    w.file(c.asset, taskId, { inLibrary: c.inLibrary, createdAt: daysAgo(120) });
    w.add('mediaDeliverableFile', { deliverableId: `v-${c.asset}`, assetId: c.asset });
  }
  const seeded = (seed.cleanup ?? []).map((c) => c.asset);
  return {
    ...w,
    tx: w.prisma as unknown as Prisma.TransactionClient,
    task: task as MediaTask,
    /** O que `updateMany`/`update` gravou, por arquivo; `task` = o que gravou na demanda. */
    get updates(): Record<string, Row> {
      const of = (where: Row): string[] => (where.id?.in ?? [where.id]) as string[];
      return Object.fromEntries(
        w.db.writes
          .filter((x) => x.op.startsWith('update'))
          .flatMap((x) => {
            const { where, data } = x.args as { where: Row; data: Row };
            return x.model === 'mediaTask' ? [['task', data]] : of(where).map((id) => [id, data]);
          }),
      );
    },
    get purged() {
      return seeded.filter((id) => !w.rows.mediaAsset.some((a) => a.id === id));
    },
  };
}

test('tipo no acervo e nome da coleção', () => {
  assert.deepEqual(['image/png', 'application/pdf', 'video/mp4', 'audio/mpeg', 'application/zip'].map((c) => libraryKindFor(c, 'DOCUMENT')), ['ARTWORK', 'ARTWORK', 'VIDEO', 'AUDIO', 'DOCUMENT']);
  assert.deepEqual([taskCollectionName(112, 'Arte · Retiro de jovens'), taskCollectionName(7, 'x'.repeat(160)).length], ['112 · Arte · Retiro de jovens', 120]);
});
test('a versão aprovada entra como "pode publicar"; a aprovada antes é arquivada; a recusada fica de fora', async () => {
  const w = makeDeps({ task: { ministryId: 'm1', eventId: 'e1' }, versions: [{ id: 'v1', finalDecision: 'CHANGES_REQUESTED', assets: ['a1'] }, { id: 'v2', finalDecision: 'APPROVED', assets: ['a2'] }, { id: 'v3', finalDecision: 'APPROVED', assets: ['a3'] }] });
  await w.library.enter(w.tx, { task: w.task, deliverableId: 'v3', collectionId: 'c1', now });   // os três arquivos são image/png
  assert.deepEqual(w.updates.a3, { inLibrary: true, collectionId: 'c1', usage: 'PUBLISHABLE', kind: 'ARTWORK', ministryId: 'm1', eventId: 'e1' });
  assert.deepEqual([w.updates.a2, w.updates.a1, w.updates.task.collectionId], [{ archivedAt: now }, undefined, 'c1']);
});
test('limpeza: só arquivo fora do acervo, de demanda publicada ou cancelada há mais de 90 dias', async () => {
  const w = makeDeps({ cleanup: [{ asset: 'old', inLibrary: false, publishedDaysAgo: 91 }, { asset: 'kept', inLibrary: true, publishedDaysAgo: 91 }, { asset: 'recent', inLibrary: false, canceledDaysAgo: 89 }, { asset: 'open', inLibrary: false }] });
  assert.deepEqual([await w.library.purgeUnapproved(now), w.purged], [1, ['old']]);
});
