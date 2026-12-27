import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import type { ApprovalFlowService } from '../approvals/approval-flow.service';
import type { AlbumsService } from '../photos/albums.service';
import { check, member, newRow, OTHER_TENANT, type Row, TENANT } from '../settings/testing';
import { taskWorld } from '../tasks/testing';
import { MediaJobsService } from '../worker/media-jobs.service';
import { MediaInsightsController } from './insights.controller';
import { overviewAccess } from './overview-access';
import { taskCounters } from './overview-blocks';
import { MediaOverviewService } from './overview.service';

const NOW = new Date('2026-12-21T02:59:59Z'); // 23h59 de 20/12 em Brasília
const ROWS = (
  [
    ['TODO', '2026-12-20'],
    ['IN_PROGRESS', '2026-12-18'],
    ['CHANGES_REQUESTED', null],
    ['IN_APPROVAL', '2026-12-25'],
    ['APPROVED', '2026-12-01'],
    ['PUBLISHED', null],
    ['CANCELED', '2026-12-01'],
  ] as const
).map(([status, due]) => ({ status, dueDate: due ? new Date(`${due}T00:00:00Z`) : null }));

/** Banco em memória com as sete demandas (as duas primeiras do `u1`) e uma de outra igreja. */
function harness() {
  const w = taskWorld();
  ROWS.forEach((r, n) => w.task(`t${n + 1}`, { ...r, assigneeId: n < 2 ? 'u1' : null }));
  w.task('fora', { tenantId: OTHER_TENANT.id, status: 'TODO', assigneeId: 'u1', dueDate: new Date('2026-12-01T00:00:00Z') });
  const pending = Array.from({ length: 6 }, (_, n) => ({
    stepId: `s${n}`,
    deliverableId: `d${n}`,
    task: { id: `t${n}`, number: n, title: `Peça ${n}` },
    version: 1,
    dueAt: null,
    overdue: false,
  }));
  const flow = { pending: async () => pending } as unknown as ApprovalFlowService;
  const albumCalls: Row[] = [];
  const albums = {
    list: async (_: unknown, q: Row) => {
      albumCalls.push(q);
      return { items: [{ id: 'a1', title: 'Domingo', date: '2026-12-20', displayState: 'READY', counts: { photos: 12 } }], total: 1, page: 1, limit: 4 };
    },
  } as unknown as AlbumsService;
  const requestCounts: Row[] = [];
  const count = w.db.mediaRequest.count;
  Object.assign(w.db.mediaRequest, { count: (args: Row) => (requestCounts.push(args), count(args)) });
  const svc = new MediaOverviewService(w.prisma, flow, albums, new MediaJobsService(w.prisma));
  return { ...w, svc, requestCounts, albumCalls };
}

test('quem vê o quê', () => {
  assert.deepEqual(overviewAccess(member({ MEDIA: 'VIEW' })), { production: true, team: false, coordination: false, photos: false });
  assert.deepEqual(overviewAccess(member({ MEDIA: 'EDIT' })), { production: true, team: true, coordination: false, photos: false });
  assert.deepEqual(overviewAccess(member({ MEDIA_PHOTOS: 'VIEW' })), { production: false, team: false, coordination: false, photos: true });
  assert.deepEqual(overviewAccess(member({ MEDIA_ADMIN: 'VIEW' })), { production: true, team: true, coordination: true, photos: true });
});

test('os quatro números, com a atrasada que vence à meia-noite de Brasília', () => {
  assert.deepEqual(taskCounters(ROWS, NOW), { inProduction: 3, waitingApproval: 1, late: 1 });
  assert.equal(taskCounters(ROWS, new Date('2026-12-21T03:00:00Z')).late, 2);
});

test('voluntário de produção só recebe as próprias demandas', async () => {
  const h = harness();
  const out = await h.svc.get(member({ MEDIA: 'VIEW' }, TENANT.id, 'u1'), NOW);
  assert.deepEqual([out.counters, out.upcoming, out.photos, out.uploads, out.attention, out.failed], [null, null, null, null, null, []]);
  assert.deepEqual([out.mine?.total, out.mine?.items.map((t) => t.id)], [2, ['t2', 't1']]);
  assert.ok(h.seen.length > 0 && h.seen.every((where) => where.assigneeId === 'u1' && where.tenantId === TENANT.id));
  assert.deepEqual([out.toApprove?.total, out.toApprove?.items.length], [6, 5]);
});

test('quem não é coordenação nunca recebe dinheiro nem pedidos na entrada', async () => {
  for (const p of [{ MEDIA: 'EDIT' }, { MEDIA: 'EDIT', MEDIA_PHOTOS: 'EDIT' }, { MEDIA_PHOTOS: 'EDIT' }] as const) {
    const h = harness();
    const out = await h.svc.get(member(p), NOW);
    const hidden = [out.counters?.inbox ?? null, out.counters?.inboxNeedsInfo ?? null, out.photos?.month ?? null, out.attention];
    assert.deepEqual(hidden, [null, null, null, null]);
    assert.equal(h.requestCounts.length, 0); // nem consulta os pedidos
  }
});

test('voluntário de fotos só recebe os álbuns', async () => {
  const h = harness();
  const out = await h.svc.get(member({ MEDIA_PHOTOS: 'VIEW' }), NOW);
  assert.deepEqual([out.counters, out.upcoming, out.mine, out.toApprove, out.uploads, out.attention], [null, null, null, null, null, null]);
  assert.deepEqual(out.photos, { albums: [{ id: 'a1', title: 'Domingo', date: '2026-12-20', displayState: 'READY', photoCount: 12 }], month: null });
  assert.ok(!h.albumCalls[0].status.includes('CLOSED') && h.albumCalls[0].limit === 4);
});

test('coordenação recebe tudo; um bloco que falha não derruba os outros', async () => {
  const h = harness();
  const add = (model: 'mediaRequest' | 'mediaAsset' | 'mediaRule' | 'mediaAlbum', data: Row) =>
    h.rows[model].push(newRow(model, { tenantId: TENANT.id, ...data }));
  for (const status of ['RECEIVED', 'RECEIVED', 'NEEDS_INFO', 'ACCEPTED']) add('mediaRequest', { status });
  add('mediaRequest', { status: 'RECEIVED', tenantId: OTHER_TENANT.id });
  add('mediaAsset', { status: 'IN_REVIEW', source: 'UPLOAD_LINK' });
  add('mediaAsset', { status: 'IN_REVIEW', source: 'UPLOAD' });
  add('mediaRule', { active: false, disabledReason: 'Falhou 5 vezes seguidas.' });
  const closed = new Date('2026-12-10T00:00:00Z');
  add('mediaAlbum', { status: 'READY', closesAt: closed });
  add('mediaAlbum', { status: 'PUBLISHED', closesAt: closed });
  add('mediaAlbum', { status: 'READY', closesAt: closed, tenantId: OTHER_TENANT.id });
  add('mediaRule', { active: false }); // desligada por alguém: não pede atenção
  const { findMany } = h.db.mediaTask;
  Object.assign(h.db.mediaTask, {
    findMany: (args: Row) => (args.take && !args.where.assigneeId ? Promise.reject(new Error('banco fora')) : findMany(args)),
  });
  const out = await h.svc.get(member({ MEDIA_ADMIN: 'VIEW' }), NOW);
  assert.deepEqual(out.counters, { inbox: 2, inboxNeedsInfo: 1, inProduction: 3, waitingApproval: 1, late: 1 });
  assert.deepEqual([out.upcoming, out.failed, out.uploads, out.photos?.month], [null, ['upcoming'], { inReview: 1 }, null]);
  assert.deepEqual(out.attention, [{ kind: 'RULES_DISABLED', count: 1 }, { kind: 'ALBUMS_OVERDUE', count: 1 }]); // só o que tem número
});

test('próximas entregas: da mais atrasada para a mais distante, sem as aprovadas', async () => {
  const out = await harness().svc.get(member({ MEDIA: 'EDIT' }), NOW);
  assert.deepEqual(
    out.upcoming?.map((t) => [t.id, t.dueState, t.assignee?.name ?? null]),
    [['t2', 'LATE', 'Um de Teste'], ['t1', 'DUE_SOON', 'Um de Teste'], ['t4', 'ON_TIME', null]],
  );
});

test('rotas: a visão geral abre para qualquer permissão de Mídia; os indicadores, só para MEDIA_ADMIN', () => {
  for (const p of [{ MEDIA: 'VIEW' }, { MEDIA_PHOTOS: 'VIEW' }, { MEDIA_ADMIN: 'VIEW' }] as const) {
    assert.ok(check(MediaInsightsController, 'overview', member(p)));
  }
  for (const m of ['requests', 'tasks', 'approvals']) {
    assert.ok(check(MediaInsightsController, m, member({ MEDIA_ADMIN: 'VIEW' })));
    assert.throws(() => check(MediaInsightsController, m, member({ MEDIA: 'EDIT', MEDIA_PHOTOS: 'EDIT' })), ForbiddenException);
  }
});
