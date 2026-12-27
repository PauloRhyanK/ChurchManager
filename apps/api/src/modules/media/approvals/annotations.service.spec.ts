import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AnnotationsService } from './annotations.service';
import { validateAnnotationTarget } from './approval-rules';
import { approvalWorld, coordination, team } from './testing/approval-world';

/** Etapa s1 da versão v2 (arquivo f2); f1 é da v1; c9 é comentário de um usuário do painel em f2. */
function makeDeps(seed: { stepStatus?: string; own?: string[]; ownCount?: number } = {}) {
  const w = approvalWorld();
  w.task('t1', { status: 'IN_APPROVAL' });
  for (const n of [1, 2]) {
    w.add('mediaDeliverable', { id: `v${n}`, taskId: 't1', version: n, sentForApprovalAt: new Date() });
    w.file(`a${n}`, 't1');
    w.add('mediaDeliverableFile', { id: `f${n}`, deliverableId: `v${n}`, assetId: `a${n}` });
  }
  w.add('mediaApprovalStep', { id: 's1', deliverableId: 'v2', stepOrder: 1, approverType: 'REQUESTER', approverName: 'Marcos Silva', status: seed.stepStatus ?? 'OPEN' });
  w.add('mediaAnnotation', { id: 'c9', deliverableFileId: 'f2', stepId: 's1', authorId: 'ana', authorName: 'Ana de Teste', body: 'Do painel' });
  const own = seed.own ?? Array.from({ length: seed.ownCount ?? 0 }, (_, i) => `own-${i}`);
  for (const id of own) w.add('mediaAnnotation', { id, deliverableFileId: 'f2', stepId: 's1', authorName: 'Marcos Silva', body: 'Meu' });
  return {
    ...w,
    annotations: new AnnotationsService(w.prisma, w.access),
    get created() {
      return w.db.writes.filter((x) => x.model === 'mediaAnnotation' && x.op === 'create').map((x) => (x.args as { data: Record<string, unknown> }).data);
    },
  };
}

test('ponto só em imagem, instante só em vídeo e áudio (Review Focus 4)', () => {
  for (const [m, a] of [['IMAGE', { posX: 0.31, posY: 0.22 }], ['VIDEO', { timeSeconds: 12.5 }], ['FILE', {}]] as const) assert.doesNotThrow(() => validateAnnotationTarget(m, a));
  for (const [m, a] of [['IMAGE', { posX: 0.3 }], ['IMAGE', { posX: 1.2, posY: 0.5 }], ['IMAGE', { timeSeconds: 3 }], ['FILE', { posX: 0.1, posY: 0.1 }], ['VIDEO', { posX: 0.1, posY: 0.1 }]] as const)
    assert.throws(() => validateAnnotationTarget(m, a), BadRequestException);
});
test('pelo link: só na versão da própria etapa, só com ela aberta, só apaga os próprios, até 50 por arquivo', async () => {
  const open = makeDeps();   // etapa s1 (OPEN) da versão v2, arquivo f2; f1 é da v1; c9 é comentário de outra pessoa em f2
  const mine = await open.annotations.addFromLink('s1', { deliverableFileId: 'f2', body: 'A data está pequena', posX: 0.31, posY: 0.22 });
  assert.deepEqual([open.created[0].stepId, open.created[0].authorId, open.created[0].authorName], ['s1', null, 'Marcos Silva']);
  await assert.rejects(() => open.annotations.addFromLink('s1', { deliverableFileId: 'f1', body: 'x' }), NotFoundException);
  await assert.rejects(() => open.annotations.removeFromLink('s1', 'c9'), NotFoundException);
  await open.annotations.removeFromLink('s1', mine.id);
  const closed = makeDeps({ stepStatus: 'DECIDED', own: ['c1'] });
  await assert.rejects(() => closed.annotations.addFromLink('s1', { deliverableFileId: 'f2', body: 'x' }), ConflictException);
  await assert.rejects(() => closed.annotations.removeFromLink('s1', 'c1'), ConflictException);
  await assert.rejects(() => makeDeps({ ownCount: 50 }).annotations.addFromLink('s1', { deliverableFileId: 'f2', body: 'x' }), ConflictException);
});
test('no painel: rascunho não recebe comentário; o de quem aprova conta para a etapa; só autor ou coordenação apaga', async () => {
  const w = makeDeps();
  w.add('mediaDeliverable', { id: 'v3', taskId: 't1', version: 3 });
  w.file('a3', 't1');
  w.add('mediaDeliverableFile', { id: 'f3', deliverableId: 'v3', assetId: 'a3' });
  await assert.rejects(() => w.annotations.addFromPanel(team, 't1', 'v3', { deliverableFileId: 'f3', body: 'x' }), ConflictException);
  await w.annotations.addFromPanel(team, 't1', 'v2', { deliverableFileId: 'f2', body: 'Da equipe' });
  await assert.rejects(() => w.annotations.addFromPanel(team, 't1', 'v2', { deliverableFileId: 'f1', body: 'x' }), NotFoundException);
  assert.equal(w.created[0].stepId, null);
  await w.annotations.setResolved(team, 'c9', true);
  assert.ok(w.rows.mediaAnnotation.find((a) => a.id === 'c9')!.resolvedAt);
  w.add('mediaAnnotation', { id: 'c8', deliverableFileId: 'f2', authorId: 'u2', authorName: 'Outra pessoa', body: 'x' });
  await assert.rejects(() => w.annotations.remove(team, 'c8'));
  await w.annotations.remove(coordination, 'c8');
});
test('comentário da coordenação na etapa de outra pessoa não conta como se fosse dela', async () => {
  const w = makeDeps();
  const step = w.rows.mediaApprovalStep[0];
  const add = async () => {
    await w.annotations.addFromPanel(coordination, 't1', 'v2', { deliverableFileId: 'f2', body: 'Da coordenação' });
    return w.created.at(-1)!.stepId;
  };
  assert.equal(await add(), null);
  Object.assign(step, { approverType: 'USER', approverUserId: 'outra-pessoa' });
  assert.equal(await add(), null);
  step.approverUserId = coordination.userId;
  assert.equal(await add(), 's1');
  Object.assign(step, { approverType: 'COORDINATION', approverUserId: null });
  assert.equal(await add(), 's1');
});
