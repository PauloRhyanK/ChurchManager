import assert from 'node:assert/strict';
import test from 'node:test';
import type { PrismaService } from '../../../prisma/prisma.service';
import { messages, parse, type Row, TENANT } from '../settings/testing';
import type { MediaTeamService } from '../settings/media-team.service';
import { InsightsQueryDto } from './insights-query.dto';
import { MediaInsightsService } from './insights.service';

/** Prisma falso que guarda o `where` de cada consulta e devolve as linhas dadas por model. */
function make(rows: Record<string, Row[]> = {}) {
  const wheres: Row[] = [];
  const model = (name: string) => ({
    findMany: async (args: Row) => (wheres.push(args.where), rows[name] ?? []),
    count: async (args: Row) => (wheres.push(args.where), 0),
  });
  const prisma = new Proxy({}, { get: (_, name: string) => model(name) }) as unknown as PrismaService;
  const team = { list: async () => [{ id: 'ana', name: 'Ana', email: 'ana@exemplo.org' }] } as unknown as MediaTeamService;
  return { svc: new MediaInsightsService(prisma, team), wheres };
}
const Q = { from: '2026-10-01', to: '2026-10-31' };

test('toda consulta dos indicadores é da igreja, inclusive com comparação', async () => {
  for (const block of ['requests', 'tasks', 'approvals'] as const) {
    const { svc, wheres } = make();
    const out = await svc[block](TENANT.id, { ...Q, compare: true });
    assert.deepEqual([out.period.days, out.previous], [31, { from: '2026-08-31', to: '2026-09-30' }]);
    assert.ok(wheres.length > 0 && wheres.every((where) => where.tenantId === TENANT.id), block);
  }
});

test('comparação só vem quando pedida; quem saiu da equipe continua na carga enquanto tiver número', async () => {
  const task = (over: Row) => ({
    id: 'x', createdAt: new Date('2026-10-01T12:00:00Z'), startedAt: null, approvedAt: new Date('2026-10-05T12:00:00Z'),
    dueDate: null, approvalRound: 1, pieceTypeId: null, assigneeId: 'saiu', request: null, status: 'APPROVED', ...over,
  });
  const { svc } = make({ mediaTask: [task({})], adminUser: [{ id: 'saiu', name: 'Beto', email: 'b@exemplo.org' }] });
  const plain = await svc.tasks(TENANT.id, Q);
  assert.deepEqual(plain.delivered, { value: 1 });
  assert.deepEqual(plain.byAssignee.map((p) => [p.name, p.openNow, p.delivered]), [['Ana', 0, 0], ['Beto', 1, 1]]);
  assert.equal(plain.openNow.approvedNotPublished, 1);
  const compared = await svc.tasks(TENANT.id, { ...Q, compare: true });
  assert.deepEqual([compared.delivered.previous, 'previousAvgDays' in compared.leadTime, 'previousRate' in compared.onTime], [1, true, true]);
});

test('período na URL: data inválida responde 400; compare chega como texto', async () => {
  assert.equal(await messages(InsightsQueryDto, { ...Q, compare: 'true' }), null);
  assert.equal((await parse(InsightsQueryDto, { compare: 'true' })).compare, true);
  assert.equal((await parse(InsightsQueryDto, { compare: 'false' })).compare, false);
  assert.ok(await messages(InsightsQueryDto, { from: '2026-13-40' }));
});
